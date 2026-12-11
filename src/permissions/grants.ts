import type { Check } from "./analyze.ts";
import { surfaceFamilyMembers, surfaceFamilyOf } from "./access-intent/path-surfaces.ts";
import type { Ruleset } from "./policy/rule.ts";

/** The temporary rules shown to the user are exactly the ones the gate installs. */
export function temporaryRules(checks: readonly Check[], both = false): Ruleset {
  const rules: Ruleset = [];
  for (const check of checks.filter((check) => check.result.state === "ask")) {
    const surfaces = both ? surfaceFamilyMembers(surfaceFamilyOf(check.surface)) ?? [check.surface] : [check.surface];
    for (const surface of surfaces) for (const pattern of check.patterns) {
      if (!rules.some((rule) => rule.surface === surface && rule.pattern === pattern)) rules.push({
        surface, pattern, ...(surface === "bash" ? { exact: true } : {}), action: "allow", layer: "session", origin: "session",
      });
    }
  }
  return rules;
}
