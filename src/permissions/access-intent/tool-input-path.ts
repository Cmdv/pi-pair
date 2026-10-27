/** Adapted from @gotgenes/pi-permission-system 41.0.0.
 * Copyright (c) 2026 MasuRii and Christopher D. Lasher.
 * MIT license: see src/permissions/LICENSE. */
import { toRecord } from "../value-guards.ts";
import { classifyToolKind } from "./tool-kind.ts";

/** Conventional file targets; shell tools use the parsed command's paths instead. */
export function getToolInputPath(toolName: string, input: unknown): string | null {
  const record = toRecord(input);
  if (classifyToolKind(toolName) === "bash") return null;
  const path = classifyToolKind(toolName) === "mcp" ? toRecord(record.arguments).path : record.path;
  // Match the file the native tool opens, including significant leading/trailing spaces.
  return typeof path === "string" && path.length > 0 ? path : null;
}
