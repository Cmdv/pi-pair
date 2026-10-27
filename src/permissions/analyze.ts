import { BashProgram } from "./access-intent/bash/program.ts";
import { capabilitySurfaceForEffect, capabilitySurfaceForTool } from "./access-intent/path-surfaces.ts";
import { getToolInputPath } from "./access-intent/tool-input-path.ts";
import type { PermissionConfig } from "./config/store.ts";
import { PathNormalizer } from "./path/path-normalizer.ts";
import { pathFlavorForPlatform } from "./path/path-flavor.ts";
import { PermissionManager } from "./policy/permission-manager.ts";
import { PermissionResolver } from "./policy/permission-resolver.ts";
import { resolveBashCommandCheck, resolveCommandUnit } from "./policy/bash-command.ts";
import type { Ruleset } from "./policy/rule.ts";
import type { PermissionCheckResult } from "./types.ts";

export type Check = { surface: string; value: string; patterns: readonly string[]; result: PermissionCheckResult; resolved?: string };
export type Analysis = { checks: Check[]; parts: { text: string; state: "allow" | "ask" | "deny" }[]; target?: string };

/** Evaluate every independent gate before asking, so a later deny cannot be hidden by an earlier ask. */
export async function analyze(config: PermissionConfig, tool: string, input: Record<string, unknown>, grants: Ruleset = []): Promise<Analysis> {
  const flavor = pathFlavorForPlatform(process.platform), normalizer = new PathNormalizer(flavor, config.cwd);
  const manager = new PermissionManager({ ...config.scopes(), flavor, mcpServerNames: config.mcpServerNames() });
  const resolver = new PermissionResolver(manager, [...config.sessionRules, ...grants]);
  const checks: Check[] = [], parts: Analysis["parts"] = [];
  const pathCheck = (surface: string, path: ReturnType<PathNormalizer["forPath"]>, explicitOnly = false) => {
    const result = resolver.resolve({ kind: "access-path", surface, path });
    if (explicitOnly && result.matchedPattern === undefined) return;
    checks.push({ surface, value: path.value(), patterns: normalizer.approvalPatternsFor(path), result, resolved: path.resolvedAlias() });
  };
  const alias = config.merged.shellTools?.[tool];
  if (tool === "bash" || alias) {
    const command = input[alias?.commandArgument ?? "command"];
    if (typeof command !== "string") throw new Error("The shell tool has no valid command to check.");
    const workdir = alias?.workdirArgument ? input[alias.workdirArgument] : undefined;
    if (workdir !== undefined && typeof workdir !== "string") throw new Error("The shell tool has an invalid working directory.");
    const program = await BashProgram.parse(command, normalizer, { workdir, commandEffects: config.declarations });
    const units = program.commands(), result = resolveBashCommandCheck(command, units, undefined, resolver);
    for (const unit of units) { const checked = resolveCommandUnit(unit, command, undefined, resolver); parts.push({ text: unit.text, state: checked.state }); }
    if (!parts.length) parts.push({ text: command, state: result.state });
    // A malformed/opaque program is granted exactly, not by a guessed command prefix.
    const asking = result.askingUnits?.map((unit) => unit.command) ?? [result.command ?? command];
    checks.push({ surface: "bash", value: command, patterns: asking, result });
    for (const { path, effect } of program.pathRuleCandidates()) pathCheck(capabilitySurfaceForEffect("path", effect.effect), path, true);
    for (const { path, effect } of program.externalAccesses()) pathCheck(capabilitySurfaceForEffect("external_directory", effect.effect), path);
    return { checks, parts };
  }
  const raw = getToolInputPath(tool, input);
  if (raw !== null) {
    const path = normalizer.forToolPath(tool, raw);
    if (!path.boundaryValue()) throw new Error("The file's resolved location is unavailable.");
    if (/[\x00-\x1f\x7f]/.test(path.value())) throw new Error("This file path contains control characters and cannot be safely reviewed.");
    pathCheck(tool, path);
    pathCheck(capabilitySurfaceForTool("path", tool), path, true);
    if (normalizer.isBoundaryOutsideWorkingDirectory(path.boundaryValue())) pathCheck(capabilitySurfaceForTool("external_directory", tool), path);
    return { checks, parts, target: path.boundaryValue() };
  }
  const result = resolver.resolve({ kind: "tool", surface: tool, input });
  checks.push({ surface: result.source === "mcp" ? "mcp" : tool, value: result.target ?? tool, patterns: [result.target ?? "*"], result });
  return { checks, parts };
}
