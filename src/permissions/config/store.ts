import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../../core/atomic.ts";
import { foldDeclaredCommandEffects, NO_DECLARED_COMMAND_EFFECTS } from "./command-effects-config.ts";
import { loadUnifiedConfig, mergeUnifiedConfigs, validateUnifiedConfig, type UnifiedPermissionConfig } from "./config-loader.ts";
import type { FlatPermissionConfig, PatternValue, ScopeConfig } from "../types.ts";
import { normalizeFlatConfig, expandDirectionalSugar } from "../policy/normalize.ts";
import type { Rule } from "../policy/rule.ts";

export type ConfigScope = "global" | "project" | "session";
export type PermissionOptions = { askPlacement: "overlay" | "prompt"; reviewEdits: boolean; yolo: "off" | "on" | "diffs" };
export type PermissionRule = { scope: ConfigScope; surface: string; pattern: string; action: PatternValue; grant?: string };

/** The agreed initial policy; explicitly configured policy replaces it, never merges with hidden allows. */
export const DEFAULT_PERMISSION: FlatPermissionConfig = {
  "*": "allow", path_read: "allow", path_write: "allow", external_directory_read: "allow", external_directory_write: "ask",
  bash: { "*": "allow", "rm *": "ask", "git push *": "ask" }, read: "allow", write: "ask", edit: "ask", delete: "ask",
};

/** Global / trusted current directory / ephemeral session, using the reference's merge semantics. */
export class PermissionConfig {
  readonly agentDir: string;
  readonly cwd: string;
  readonly trusted: boolean;
  private session: UnifiedPermissionConfig = {};
  private global: UnifiedPermissionConfig = {};
  private project: UnifiedPermissionConfig = {};
  private invalidGlobal = false;
  private invalidProject = false;
  issues: string[] = [];

  constructor(agentDir: string, cwd: string, trusted: boolean) { this.agentDir = agentDir; this.cwd = cwd; this.trusted = trusted; this.refresh(); }
  path(scope: "global" | "project") { return scope === "global" ? join(this.agentDir, "extensions", "pi-pair", "config.json") : join(this.cwd, ".pi", "extensions", "pi-pair", "config.json"); }
  refresh() {
    const global = loadUnifiedConfig(this.path("global"));
    const project = this.trusted ? loadUnifiedConfig(this.path("project")) : { config: {}, issues: [] };
    this.global = global.config; this.project = project.config;
    this.invalidGlobal = global.issues.length > 0; this.invalidProject = project.issues.length > 0;
    this.issues = [...global.issues, ...project.issues];
  }
  scopes(): { global: ScopeConfig; project: ScopeConfig } {
    const configured = this.global.permission !== undefined || this.project.permission !== undefined;
    return {
      global: { permission: !configured && !this.invalidGlobal && !this.invalidProject ? DEFAULT_PERMISSION : this.global.permission, invalid: this.invalidGlobal },
      project: { permission: this.project.permission, invalid: this.invalidProject },
    };
  }
  get merged() { return mergeUnifiedConfigs(mergeUnifiedConfigs(this.global, this.project), this.session); }
  get options(): PermissionOptions { return this.optionsFor("session"); }
  optionsFor(scope: ConfigScope): PermissionOptions {
    const config = scope === "global" ? this.global : scope === "project" ? mergeUnifiedConfigs(this.global, this.project) : this.merged;
    return { askPlacement: config.askPlacement ?? "overlay", reviewEdits: config.reviewEdits !== false, yolo: config.yoloMode ? config.yoloWithDiffs ? "diffs" : "on" : "off" };
  }
  get declarations() {
    return foldDeclaredCommandEffects(foldDeclaredCommandEffects(NO_DECLARED_COMMAND_EFFECTS, this.global.commandEffects, "global"), this.project.commandEffects, "project");
  }
  get sessionRules(): Rule[] { return normalizeFlatConfig(expandDirectionalSugar(this.session.permission ?? {})).map((rule) => ({ ...rule, layer: "session", origin: "session" })); }
  rules(scope: ConfigScope): PermissionRule[] {
    const config = scope === "session" ? this.session : scope === "project" ? this.project : this.global;
    return Object.entries(config.permission ?? {}).flatMap(([surface, value]) => Object.entries(typeof value === "string" ? { "*": value } : value ?? {}).map(([pattern, action]) => ({ scope, surface, pattern, action })));
  }
  update(scope: ConfigScope, change: (config: UnifiedPermissionConfig) => UnifiedPermissionConfig) {
    if (scope === "project" && !this.trusted) throw new Error("Trust this directory in Pi before saving its permission policy.");
    const loaded = scope === "session" ? { config: this.session, issues: [] } : loadUnifiedConfig(this.path(scope));
    if (loaded.issues.length) throw new Error(`The permission config is invalid; fix it before saving. ${loaded.issues.join(" ")}`);
    const next = validateUnifiedConfig(change(structuredClone(loaded.config)));
    if (next.issues.length) throw new Error(next.issues.join(" "));
    if (scope === "session") this.session = next.config;
    else writeAtomic(this.path(scope), `${JSON.stringify(next.config, null, 2)}\n`);
    this.refresh();
  }
  setOptions(scope: ConfigScope, options: Partial<PermissionOptions>) {
    this.update(scope, (config) => ({ ...config,
      ...(options.askPlacement === undefined ? {} : { askPlacement: options.askPlacement }),
      ...(options.reviewEdits === undefined ? {} : { reviewEdits: options.reviewEdits }),
      ...(options.yolo === undefined ? {} : { yoloMode: options.yolo !== "off", yoloWithDiffs: options.yolo === "diffs" }),
    }));
  }
  saveRule(scope: ConfigScope, surface: string, pattern: string, action: PatternValue) {
    if (!surface.trim() || !pattern.trim()) throw new Error("A rule needs a tool/surface and a pattern.");
    this.update(scope, (config) => {
      const permission = config.permission ?? {}, existing = permission[surface];
      if (surface === "*") {
        if (pattern !== "*" || typeof action !== "string") throw new Error("The universal fallback takes one allow/ask/deny action, not a pattern map.");
        return { ...config, permission: { ...permission, "*": action } };
      }
      const patterns: Record<string, PatternValue> = typeof existing === "string" ? { "*": existing } : { ...existing };
      delete patterns[pattern]; // A saved rule is appended: the last matching rule wins.
      patterns[pattern] = action;
      return { ...config, permission: { ...permission, [surface]: patterns } };
    });
  }
  removeRule(rule: PermissionRule) {
    this.update(rule.scope, (config) => {
      const permission = { ...config.permission }, existing = permission[rule.surface];
      if (typeof existing === "string") delete permission[rule.surface];
      else if (existing) { const patterns = { ...existing }; delete patterns[rule.pattern]; if (Object.keys(patterns).length) permission[rule.surface] = patterns; else delete permission[rule.surface]; }
      return { ...config, permission };
    });
  }
  /** Only the explicitly selected rule/effect settings are taken over; no yolo, chain, notifications or forwarding. */
  importRules(scope: "global" | "project") {
    if (scope === "project" && !this.trusted) throw new Error("Trust this directory in Pi before importing its rules.");
    const path = scope === "global" ? join(this.agentDir, "extensions", "pi-permission-system", "config.json") : join(this.cwd, ".pi", "extensions", "pi-permission-system", "config.json");
    if (!existsSync(path)) return false;
    const loaded = loadUnifiedConfig(path);
    if (loaded.issues.length) throw new Error(loaded.issues.join(" "));
    const { permission, shellTools, commandEffects, piInfrastructureReadPaths } = loaded.config;
    this.update(scope, (config) => ({ ...mergeUnifiedConfigs(config, { permission, shellTools, piInfrastructureReadPaths }),
      ...(commandEffects === undefined ? {} : { commandEffects: { ...config.commandEffects, ...commandEffects } }),
    }));
    return true;
  }
  mcpServerNames(): string[] {
    const files = [join(this.agentDir, "mcp.json"), ...(this.trusted ? [join(this.cwd, ".pi", "mcp.json")] : [])];
    return [...new Set(files.flatMap((file) => {
      if (!existsSync(file)) return [];
      try { const config = JSON.parse(readFileSync(file, "utf8")); return Object.keys(config.mcpServers ?? {}); } catch { return []; }
    }))];
  }
}
