/** Presentation metadata shared by the storage readers and their consumers. Never write authority. */
import type { Profile } from "../work/profile.ts";
import type { WorkRecord } from "./model.ts";
import type { GlobalProject } from "./global/catalog.ts";

export type Entry = { id: string; kind: "plan" | "work"; title: string; goal?: string; taskNames?: string[]; created: string; changed: string; open: boolean; note: string; onPlan: boolean; planId?: string; planTitle?: string; sessions: string[]; used?: boolean; status?: WorkRecord["status"]; learning?: boolean; hasPath?: boolean; steps?: { done: number; total: number; unit?: "lessons" }; profile?: Profile; taskTotal?: number; doneTotal?: number; acceptedTotal?: number; linkedCount?: number; project?: GlobalProject };
