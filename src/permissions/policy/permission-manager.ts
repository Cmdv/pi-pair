/** Adapted from @gotgenes/pi-permission-system 41.0.0.
 * Copyright (c) 2026 MasuRii and Christopher D. Lasher.
 * MIT license: see src/permissions/LICENSE. */
import type { ResolvedAccessIntent } from "../access-intent/access-intent.ts";
import { normalizeBashCommand, normalizeInput } from "../access-intent/input-normalizer.ts";
import { surfaceFamilyOf } from "../access-intent/path-surfaces.ts";
import { classifyToolKind } from "../access-intent/tool-kind.ts";
import { type PathFlavor, posixPathFlavor } from "../path/path-flavor.ts";
import { type FlatPermissionConfig, type PermissionCheckResult, type PermissionState, type ScopeConfig, isPermissionState } from "../types.ts";
import { normalizeFlatConfig, relocateMcpToolKeyRules } from "./normalize.ts";
import type { Rule, RuleOrigin, Ruleset } from "./rule.ts";
import { evaluate, evaluateAnyValue, floorAllowsToAsk, isSurfaceFullyDenied, rewriteAsksToYolo } from "./rule.ts";
import { type MergedScopes, mergeScopesWithOrigins } from "./scope-merge.ts";
import { composeRuleset, synthesizeBaseline, synthesizeDefaults } from "./synthesize.ts";

const SPECIAL_PERMISSION_KEYS = new Set(["external_directory", "path"]);

export interface PermissionManagerOptions {
  global?: ScopeConfig;
  project?: ScopeConfig;
  flavor?: PathFlavor;
  mcpServerNames?: readonly string[];
  isYoloEnabled?: () => boolean;
}

/** A snapshot of global and trusted-directory policy; no agents, forwarding or service registry. */
export class PermissionManager {
  private readonly flavor: PathFlavor;
  private readonly mcpServerNames: readonly string[];
  private readonly isYoloEnabled: () => boolean;
  readonly rules: Ruleset;

  constructor(options: PermissionManagerOptions = {}) {
    this.flavor = options.flavor ?? posixPathFlavor;
    this.mcpServerNames = options.mcpServerNames ?? [];
    this.isYoloEnabled = options.isYoloEnabled ?? (() => false);
    const global = options.global?.invalid ? {} : options.global ?? {};
    const project = options.project?.invalid ? {} : options.project ?? {};
    const { mergedPermission, origins } = mergeScopesWithOrigins([["global", global], ["project", project]]);
    const fallback = isPermissionState(mergedPermission["*"]) ? mergedPermission["*"] : "ask";
    const fallbackOrigin: RuleOrigin = origins.get("*")?.get("*") ?? "builtin";
    const config = buildConfigRules(mergedPermission, origins);
    const composed = composeRuleset(synthesizeDefaults(fallback, fallbackOrigin), synthesizeBaseline(config), relocateMcpToolKeyRules(config).rules);
    this.rules = options.project?.invalid ? floorAllowsToAsk(composed) : composed;
  }

  private resolvePermissions(_agentName?: string) { return { composedRules: this.rules }; }

getComposedConfigRules(agentName?: string): Ruleset {
    const { composedRules } = this.resolvePermissions(agentName);
    return composedRules.filter((r) => r.layer === "config");
  }

getToolPermission(toolName: string, agentName?: string): PermissionState {
    const { composedRules } = this.resolvePermissions(agentName);
    const name = toolName.trim();
    if (classifyToolKind(name) === "mcp-tool") {
      return this.resolvePiMcpTool(name, composedRules);
    }
    // Every other surface (special, bash, mcp, skill, path-bearing, and
    // extension tools) resolves its tool-level state identically: evaluate the
    // surface name against the "*" catch-all value.
    return evaluate(name, "*", composedRules, this.flavor).action;
  }

isToolFullyDenied(toolName: string, agentName?: string): boolean {
    const { composedRules } = this.resolvePermissions(agentName);
    const name = toolName.trim();
    if (classifyToolKind(name) === "mcp-tool") {
      return this.resolvePiMcpTool(name, composedRules) === "deny";
    }
    return isSurfaceFullyDenied(name, composedRules, this.flavor);
  }

private resolvePiMcpTool(
    toolName: string,
    composedRules: Ruleset,
  ): PermissionState {
    const { surface, values } = normalizeInput(
      toolName,
      undefined,
      this.mcpServerNames,
    );
    return evaluateAnyValue(surface, values, composedRules, this.flavor).rule
      .action;
  }

check(
    intent: ResolvedAccessIntent,
    sessionRules?: Ruleset,
  ): PermissionCheckResult {
    const { composedRules } = this.resolvePermissions(intent.agentName);
    const composedWithSession: Ruleset = sessionRules?.length
      ? [...composedRules, ...sessionRules]
      : composedRules;
    // Apply the yolo rewrite post-cache so the resolved-permissions cache and
    // the display surfaces (getComposedConfigRules / getToolPermission) stay
    // yolo-free — only the resolution path sees the ask→allow rewrite (#526).
    const fullRules: Ruleset = this.isYoloEnabled()
      ? rewriteAsksToYolo(composedWithSession)
      : composedWithSession;

    if (intent.kind === "path-values") {
      const lookupValues =
        intent.values.length > 0 ? [...intent.values] : ["*"];
      return buildCheckResult(
        intent.surface,
        lookupValues,
        {},
        intent.surface,
        intent.surface,
        fullRules,
        this.flavor,
      );
    }

    if (intent.kind === "bash-command") {
      const { surface, values, resultExtras } = normalizeBashCommand(
        intent.command,
        intent.spellings,
      );
      const { result, matchedValue } = evaluateCheck(
        surface,
        values,
        resultExtras,
        surface,
        surface,
        fullRules,
        this.flavor,
      );
      // `values[0]` is the unit as typed, and the evaluator reports the first
      // value the winning rule matches, so any other value is a spelling the
      // typed text did not match.
      return matchedValue === values[0]
        ? result
        : { ...result, matchedSpelling: matchedValue };
    }

    // kind === "tool"
    const toolName = intent.surface.trim();
    const { surface, values, resultExtras } = normalizeInput(
      toolName,
      intent.input,
      this.mcpServerNames,
    );
    return buildCheckResult(
      surface,
      values,
      resultExtras,
      toolName,
      intent.surface,
      fullRules,
      this.flavor,
    );
  }
}

function buildCheckResult(
  surface: string,
  values: string[],
  resultExtras: Record<string, unknown>,
  normalizedToolName: string,
  toolName: string,
  fullRules: Ruleset,
  flavor: PathFlavor,
): PermissionCheckResult {
  return evaluateCheck(
    surface,
    values,
    resultExtras,
    normalizedToolName,
    toolName,
    fullRules,
    flavor,
  ).result;
}

function evaluateCheck(
  surface: string,
  values: string[],
  resultExtras: Record<string, unknown>,
  normalizedToolName: string,
  toolName: string,
  fullRules: Ruleset,
  flavor: PathFlavor,
): { result: PermissionCheckResult; matchedValue: string } {
  const { rule, value } = evaluateAnyValue(surface, values, fullRules, flavor);

  // For MCP, replace the normalizer's fallback target with the actual
  // matched candidate value so PermissionCheckResult.target is accurate.
  const extras =
    classifyToolKind(surface) === "mcp"
      ? { ...resultExtras, target: value }
      : resultExtras;

  return {
    result: {
      toolName,
      state: rule.action,
      reason: rule.reason,
      matchedPattern:
        rule.layer === "config" || rule.layer === "session"
          ? rule.pattern
          : undefined,
      source: deriveSource(rule, normalizedToolName),
      origin: rule.origin,
      ...extras,
    },
    matchedValue: value,
  };
}

function buildConfigRules(
  mergedPermission: FlatPermissionConfig,
  origins: MergedScopes["origins"],
): Ruleset {
  const permissionWithoutUniversal: FlatPermissionConfig = Object.fromEntries(
    Object.entries(mergedPermission).filter(([k]) => k !== "*"),
  );
  return normalizeFlatConfig(permissionWithoutUniversal).map(
    (r): Rule => ({
      ...r,
      layer: "config",
      origin: origins.get(r.surface)?.get(r.pattern) ?? "builtin",
    }),
  );
}

function deriveSource(
  rule: Rule,
  toolName: string,
): PermissionCheckResult["source"] {
  if (rule.layer === "session") return "session";
  // Family membership, so a directional surface keeps reporting "special".
  if (SPECIAL_PERMISSION_KEYS.has(surfaceFamilyOf(toolName))) return "special";

  switch (classifyToolKind(toolName)) {
    case "mcp":
    case "mcp-tool":
      return rule.layer === "default" ? "default" : "mcp";
    case "skill":
      return "skill";
    case "bash":
      return "bash";
    case "path":
      // Built-in path-bearing tools (read/write/edit/grep/find/ls).
      return "tool";
    case "extension":
      // Extension tools distinguish a synthesized-default match from a rule.
      return rule.layer === "default" ? "default" : "tool";
  }
}
