/** Presentation metadata shared by the storage readers and their consumers. Never write authority. */
import type { Profile } from "../work/profile.ts";
import type { WorkRecord } from "./model.ts";
import type { GlobalProject } from "./global/catalog.ts";

export type Entry = { id: string; kind: "plan" | "work"; title: string; created: string; changed: string; open: boolean; note: string; onPlan: boolean; planId?: string; planTitle?: string; sessions: string[]; used?: boolean; status?: WorkRecord["status"]; learning?: boolean; hasPath?: boolean; profile?: Profile; taskTotal?: number; acceptedTotal?: number; linkedCount?: number; project?: GlobalProject };
