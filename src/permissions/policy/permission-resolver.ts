/** Adapted from @gotgenes/pi-permission-system 41.0.0.
 * Copyright (c) 2026 MasuRii and Christopher D. Lasher.
 * MIT license: see src/permissions/LICENSE. */
import type { AccessIntent, PathValuesAccessIntent, ResolvedAccessIntent } from "../access-intent/access-intent.ts";
import { surfaceFamilyMembers } from "../access-intent/path-surfaces.ts";
import type { PermissionCheckResult } from "../types.ts";
import type { PermissionManager } from "./permission-manager.ts";
import { mostRestrictiveOf } from "./restrictiveness.ts";
import type { Ruleset } from "./rule.ts";

export interface ScopedPermissionResolver {
  resolve(intent: AccessIntent | PathValuesAccessIntent): PermissionCheckResult;
}

/** Path aliases are alternative names; read/write directions are independent gates. */
export class PermissionResolver implements ScopedPermissionResolver {
  private readonly manager: PermissionManager;
  private readonly session: Ruleset;
  constructor(manager: PermissionManager, session: Ruleset = []) { this.manager = manager; this.session = session; }

  resolve(intent: AccessIntent | PathValuesAccessIntent): PermissionCheckResult {
    const resolved: ResolvedAccessIntent = intent.kind === "access-path"
      ? { kind: "path-values", surface: intent.surface, values: intent.path.matchValues(), agentName: intent.agentName }
      : intent;
    const members = surfaceFamilyMembers(resolved.surface);
    if (!members) return this.manager.check(resolved, this.session);
    const [first, ...rest] = members;
    return mostRestrictiveOf([
      this.manager.check({ ...resolved, surface: first }, this.session),
      ...rest.map((surface) => this.manager.check({ ...resolved, surface }, this.session)),
    ]);
  }
}
