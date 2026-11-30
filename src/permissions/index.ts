import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { PathNormalizer } from "./path/path-normalizer.ts";
import { contentText } from "../app/conversation.ts";
import { DRIVE_UNAVAILABLE, ProjectUnavailable } from "../core/projects/directory.ts";
import { workRecord } from "../app/workspace.ts";
import type { Run } from "../app/requests/run.ts";
import type { Shell } from "../app/session.ts";
import { pathFlavorForPlatform } from "./path/path-flavor.ts";
import { surfaceFamilyMembers, surfaceFamilyOf } from "./access-intent/path-surfaces.ts";
import { analyze, type Analysis } from "./analyze.ts";
import { PermissionConfig, type ConfigScope, type PermissionRule } from "./config/store.ts";
import { askPermission, type PermissionAnswer, type PermissionRequest } from "./prompt.ts";
import { fileVersion, inputDigest, propose, verifyProposal, type Proposal } from "./proposal.ts";
import type { Rule, Ruleset } from "./policy/rule.ts";
import { CONTEXT_TOOLS, READ_TOOLS, PAIR_TOOLS, refusal, nativeChat } from "./authority.ts";
import { fileOperations, requireReadVersion } from "./files.ts";
import { editorProblem } from "../integrations/editor/messages.ts";
import { webResearchTool } from "./web-access.ts";

export const PERMISSION_ENTRY = "pair-permission";
type Receipt = { input: string; cwd: string; target?: string; proposal?: Proposal; version?: string; tool: string; signal: AbortSignal; run?: Run };
type Waiting = { request: PermissionRequest; signal: AbortSignal; run: () => Promise<PermissionAnswer>; resolve: (answer: PermissionAnswer) => void; reject: (error: unknown) => void };

/** Pi treats a null optional Bash timeout as omitted during argument validation. */
function callDigest(tool: string, input: unknown): string {
  if (tool === "bash" && input && typeof input === "object" && !Array.isArray(input) && (input as Record<string, unknown>).timeout === null) {
    const { timeout: _timeout, ...rest } = input as Record<string, unknown>;
    return inputDigest(rest);
  }
  return inputDigest(input);
}

/** Pair's opt-in authorization owner: request authority, policy, diff decisions and final execution checks. */
export class Permissions {
  private readonly pi: ExtensionAPI;
  private readonly shell: Shell;
  private readonly agentDir: string;
  private store?: PermissionConfig;
  private readonly receipts = new Map<string, Receipt>();
  /** Keep in-flight calls guarded across stop/reset, until Pi finishes their execution. */
  private readonly calls = new Set<string>();
  private readonly grants = new Map<string, Ruleset>();
  private readonly waiting: Waiting[] = [];
  private lifetime = new AbortController();
  private showing = false;
  private generation = 0;
  private input?: (ctx: ExtensionContext, label: string, signal: AbortSignal) => Promise<string | undefined>;
  private preview?: (ctx: ExtensionContext, proposal: Proposal, task: string | null, signal: AbortSignal) => Promise<(() => Promise<void>) | undefined>;
  private maxHeight?: () => number | undefined;
  private coexistenceSeen = false;
  private logWarning = false;
  private loadout?: string[];
  changed = () => {};
  get count() { return this.waiting.length; }
  get home() { return this.waiting[0]?.request.home; }

  constructor(pi: ExtensionAPI, shell: Shell, agentDir = getAgentDir()) { this.pi = pi; this.shell = shell; this.agentDir = agentDir; }
  connect(ui: { input: NonNullable<Permissions["input"]>; preview: NonNullable<Permissions["preview"]>; maxHeight?: () => number | undefined }) { this.input = ui.input; this.preview = ui.preview; this.maxHeight = ui.maxHeight; }
  config(ctx: ExtensionContext): PermissionConfig {
    if (!this.shell.projectReady(ctx.cwd)) throw new ProjectUnavailable();
    if (!this.store || this.store.cwd !== ctx.cwd || this.store.trusted !== ctx.isProjectTrusted()) this.store = new PermissionConfig(this.agentDir, ctx.cwd, ctx.isProjectTrusted());
    return this.store;
  }
  private log(ctx: ExtensionContext, kind: "review" | "debug", event: Record<string, unknown>) {
    if (!this.shell.projectReady(ctx.cwd)) return; // Do not create even a log in a replacement directory.
    try { this.config(ctx).log(kind, event); }
    catch (error) {
      if (!this.logWarning) { this.logWarning = true; ctx.ui.notify(`Pair permission log could not be written: ${String(error)}`, "warning"); }
    }
  }
  refusal(cwd: string, tool: string, run: Run | undefined) {
    if (!this.shell.projectReady(cwd)) return DRIVE_UNAVAILABLE;
    if (!run && !this.shell.on) return undefined;
    const extension = ![...READ_TOOLS, ...PAIR_TOOLS, "edit", "write"].includes(tool);
    const research = !!run && !run.append && !run.codeCheck && (["plan", "work", "guide"].includes(run.purpose) || run.purpose === "progress" && !!(run.scope.planId || run.scope.workId)) && webResearchTool(this.pi, tool);
    return (run && !nativeChat(run) ? this.shell.refusal(cwd, run) : undefined)
      ?? (extension && this.shell.active && !nativeChat(run) && !research && !["bash", "compress", "decompress", "search_context", "acp_status", "acp_cache"].includes(tool) ? "Unknown extension effects are unavailable while Pair coordinates this workspace. Stop Pair to use native extension tools." : undefined)
      ?? refusal(run, tool, this.shell.settings(cwd).driver, extension)
      ?? (run && !this.shell.memoryCurrent(run) ? "Recalled learning memory changed or was disabled. Start a new lesson request; old context grants no authority." : undefined)
      ?? (tool === "pair_lesson" && (!run?.lesson || !this.shell.canTeach(cwd, run)) ? "This request does not own an eligible Work learning context." : undefined);
  }
  requireRun(cwd: string, id: string, tool: string): Run {
    if (!this.shell.active) throw new Error("Pair is stopped. Use /pair:start before using Pair tools.");
    const run = this.receipts.get(id)?.run ?? this.shell.runs.ownerOf(id), why = this.refusal(cwd, tool, run);
    if (why || !run) throw new Error(why ?? "This tool call does not belong to a Pair request.");
    return run;
  }
  fileOperations(ctx: ExtensionContext, id: string, tool: "edit" | "write", params: unknown, signal?: AbortSignal) {
    this.assertCall(id, tool, params);
    const run = this.receipts.get(id)!.run;
    return fileOperations(this.shell, this, ctx, id, tool, params, signal, run);
  }
  sync(ctx: ExtensionContext) {
    const pi = this.pi, shell = this.shell, run = shell.runs.serving ?? shell.runs.pending[0];
    if (!shell.active) {
      if (this.loadout) pi.setActiveTools(this.loadout);
      this.loadout = undefined;
      return;
    }
    if (!shell.projectReady(ctx.cwd)) { pi.setActiveTools([]); return; }
    // Keep late-registered extension tools too. Availability is not a source/package allowlist.
    const loadout = [...new Set([...(this.loadout ?? []), ...pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name))])];
    if (!this.loadout || loadout.length !== this.loadout.length) { this.loadout = loadout; shell.tools = loadout; shell.persist(); }
    if (!run || nativeChat(run)) { pi.setActiveTools(this.loadout!); return; }
    // Check my changes sees only its own few messages, so context tools have nothing to fold: they would only add a silent turn.
    const check = !!run.codeCheck && run.purpose === "feedback";
    const wanted = [...READ_TOOLS, ...this.loadout!.filter((name) => ![...READ_TOOLS, "edit", "write", ...(check ? CONTEXT_TOOLS : [])].includes(name))], purpose = run.purpose;
    if (purpose !== "progress") wanted.push("pair_ask");
    if (run.scope.planId || run.scope.workId && workRecord(ctx.cwd, run.scope.workId).outline?.length) wanted.push("pair_read_task");
    // Saved conversation, steps and cards stay on file; the brief shows only the latest.
    if (run.scope.workId || run.scope.planId) wanted.push("pair_read");
    if (purpose === "plan" && run.scope.step !== "append" && run.scope.step !== "reorder") wanted.push("pair_plan_write");
    if (purpose === "plan" && run.scope.step === "reorder" && !run.scope.task) wanted.push("pair_plan_reorder");
    if (run.append && run.binding?.operation === "append") wanted.push("pair_add_tasks");
    if (run.scope.route) { pi.setActiveTools([...new Set([...wanted, "pair_route"])]); return; }
    if (["work", "guide", "feedback"].includes(purpose) || run?.scope.workCard) wanted.push("pair_card");
    if (run.lesson && shell.canTeach(ctx.cwd, run)) wanted.push("pair_lesson");
    if (purpose === "work" && shell.settings(ctx.cwd).driver === "model") wanted.push("edit", "write", "pair_report");
    pi.setActiveTools([...new Set(wanted)]);
  }
  listRules(ctx: ExtensionContext, scope: ConfigScope): PermissionRule[] {
    return [...this.config(ctx).rules(scope), ...(scope === "session" ? [...this.grants].flatMap(([grant, rules]) => rules.map((rule) => ({ scope, grant, surface: rule.surface, pattern: rule.pattern, action: rule.action }))) : [])];
  }
  removeRule(ctx: ExtensionContext, rule: PermissionRule) {
    if (rule.grant) this.grants.set(rule.grant, (this.grants.get(rule.grant) ?? []).filter((other) => other.surface !== rule.surface || other.pattern !== rule.pattern));
    else this.config(ctx).removeRule(rule);
    this.changed();
  }
  reset(clearSession = true) {
    this.generation++; this.lifetime.abort(); this.lifetime = new AbortController();
    for (const item of this.waiting.splice(0)) item.resolve({ kind: "no" });
    if (clearSession) { this.store = undefined; this.grants.clear(); this.logWarning = false; }
    this.receipts.clear(); this.showing = false; this.changed();
  }
  guards(id: string) { return this.shell.active || this.calls.has(id); }
  release(id: string) { this.receipts.delete(id); this.calls.delete(id); }
  async readInput(ctx: ExtensionContext, label: string, cancelled?: AbortSignal) {
    const signal = cancelled ? AbortSignal.any([this.lifetime.signal, cancelled]) : this.lifetime.signal, value = await this.input?.(ctx, label, signal);
    signal.throwIfAborted(); return value;
  }
  private scope(ctx: ExtensionContext, run?: Run) { return run?.scope.subject && run.scope.task ? `task:${run.scope.subject}:${run.scope.task}` : `session:${ctx.sessionManager.getSessionId()}`; }
  private rules(ctx: ExtensionContext, run?: Run) { return [...(this.grants.get(`session:${ctx.sessionManager.getSessionId()}`) ?? []), ...(run?.scope.task ? this.grants.get(this.scope(ctx, run)) ?? [] : [])]; }
  private addGrants(ctx: ExtensionContext, run: Run | undefined, analysis: Analysis, both = false) {
    const key = this.scope(ctx, run), rules = this.grants.get(key) ?? [];
    for (const check of analysis.checks.filter((check) => check.result.state === "ask")) for (const surface of both ? surfaceFamilyMembers(surfaceFamilyOf(check.surface)) ?? [check.surface] : [check.surface]) for (const pattern of check.patterns) {
      const rule: Rule = { surface, pattern, ...(surface === "bash" ? { exact: true } : {}), action: "allow", layer: "session", origin: "session" };
      if (!rules.some((other) => other.surface === surface && other.pattern === pattern)) rules.push(rule);
    }
    this.grants.set(key, rules);
  }
  private why(ctx: ExtensionContext): string {
    const entries = ctx.sessionManager.getBranch();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (entry.type === "message" && entry.message.role === "assistant") {
        const text = contentText(entry.message.content).trim();
        if (!text) continue;
        return text.match(/[^.!?]*[.!?]?\s*$/)?.[0]?.trim() || text;
      }
    }
    return "";
  }
  private record(request: PermissionRequest, answer: string) {
    const text = `⚠ ${request.tool} ${request.what.replace(/\s+/g, " ").slice(0, 200)} · ${answer}`;
    this.pi.appendEntry(PERMISSION_ENTRY, { text }); this.shell.conversation.event(text); this.changed();
  }
  private enqueue(request: PermissionRequest, signal: AbortSignal, run: () => Promise<PermissionAnswer>): Promise<PermissionAnswer> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ request, signal, run, resolve, reject });
      try { this.changed(); } catch (error) { this.shell.problem(error); }
      void this.pump().catch(this.shell.problem);
    });
  }
  private async pump() {
    if (this.showing) return;
    const item = this.waiting[0]; if (!item) return;
    this.showing = true;
    const generation = this.generation;
    try {
      const answer = item.signal.aborted ? { kind: "no" as const } : await item.run();
      item.resolve(answer);
    } catch (error) { item.reject(error); }
    finally {
      if (generation === this.generation) {
        this.waiting.shift(); this.showing = false;
        try { this.changed(); } catch (error) { this.shell.problem(error); }
        void this.pump().catch(this.shell.problem);
      }
    }
  }
  async authorize(event: ToolCallEvent, ctx: ExtensionContext, run = this.shell.runs.ownerOf(event.toolCallId)): Promise<{ block: true; reason: string } | undefined> {
    if (!this.shell.active) return;
    this.calls.add(event.toolCallId);
    const audit = { call: event.toolCallId, tool: event.toolName, session: ctx.sessionManager.getSessionId() };
    const blocked = (reason: string, halted = false, abortSources?: string[]) => {
      this.log(ctx, "review", { ...audit, decision: "deny", reason, ...(abortSources ? { abortSources } : {}) });
      if (halted) this.shell.conversation.halt(event.toolCallId);
      return { block: true as const, reason };
    };
    const generation = this.generation;
    const lifetime = this.lifetime.signal;
    const signal = AbortSignal.any([lifetime, ...(ctx.signal ? [ctx.signal] : []), ...(run ? [run.controller.signal] : [])]);
    let stage = "checking request authority";
    try {
      signal.throwIfAborted();
      const why = this.refusal(ctx.cwd, event.toolName, run);
      if (why) return blocked(why);
      const input: Record<string, unknown> = structuredClone(event.input);
      if ((run || this.shell.active) && !nativeChat(run) && event.toolName === "decompress" && typeof input.toFile === "string" && input.toFile.trim()) {
        return blocked("ACP file export is unavailable in Pair task requests; omit toFile to restore into context.");
      }
      const hash = callDigest(event.toolName, input);
      // Pair's registered workflow tools need request authority, not a second permission decision.
      // Their implementations still enforce task scope, revisions, saved buffers and explicit approval.
      if (PAIR_TOOLS.includes(event.toolName)) {
        this.log(ctx, "review", { ...audit, decision: "allow", reason: "Pair workflow tool" });
        this.receipts.set(event.toolCallId, { tool: event.toolName, input: hash, cwd: ctx.cwd, signal, run });
        return;
      }
      const config = this.config(ctx); config.refresh();
      const analysis = await analyze(config, event.toolName, input, this.rules(ctx, run));
      signal.throwIfAborted();
      this.log(ctx, "debug", { ...audit, checks: analysis.checks.map(({ surface, result }) => ({ surface, state: result.state, origin: result.origin, pattern: result.matchedPattern })) });
      const options = config.options, file = event.toolName === "edit" || event.toolName === "write";
      const denied = analysis.checks.find((check) => check.result.state === "deny");
      if (denied) return blocked(`Permission denied: ${denied.surface} · ${denied.result.reason ?? denied.result.matchedPattern ?? "configured rule"}.`);
      const byRules = analysis.checks.some((check) => check.result.state === "ask");
      const needsAsk = file ? options.askEdits === "always" || options.askEdits === "rules" && byRules : options.askTools === "rules" && byRules;
      const review = file && needsAsk && options.showDiffs;
      if (run && !nativeChat(run) && event.toolName === "write" && analysis.target) requireReadVersion(run, analysis.target, String(input.path));
      const version = file && !review ? fileVersion(ctx.cwd, String(input.path)) : undefined;
      let proposal: Proposal | undefined;
      if (needsAsk) {
        if (!ctx.hasUI) return blocked("Permission requires an interactive decision; no interactive UI is available.");
        if (review) {
          stage = "checking unsaved editor buffers";
          await this.shell.editor.requireSaved([String(input.path), analysis.target!], "The proposed file");
          stage = "preparing the proposed diff";
          proposal = await propose(ctx.cwd, event.toolName as "edit" | "write", input, signal);
          if (pathFlavorForPlatform(process.platform).fold(proposal.target) !== analysis.target) throw new Error("The file's location changed while preparing permission. Ask again.");
        }
        const request: PermissionRequest = { tool: event.toolName, what: String(input.command ?? input.path ?? event.toolName), home: run ? `${run.home.label}${run.scope.task && !run.home.key.startsWith("task:") && !run.home.label.split(" · ").includes(`Task ${run.scope.task}`) ? ` · Task ${run.scope.task}` : ""}` : "Pi", task: !!run?.scope.task,
          why: this.why(ctx), input, checks: analysis.checks, parts: analysis.parts, proposal, editor: this.shell.editor?.editor, trusted: ctx.isProjectTrusted(), count: () => this.waiting.length,
          destinations: { global: config.path("global"), project: config.path("project") }, issues: config.issues, options: config.merged };
        let deniedReason: string | undefined;
        const decide = () => this.enqueue(request, signal, async () => {
          signal.throwIfAborted();
          if (proposal) verifyProposal(proposal);
          let close: (() => Promise<void>) | undefined;
          let answer: PermissionAnswer;
          try {
            if (proposal) {
              stage = "opening the editor preview";
              const previewStarted = performance.now();
              this.log(ctx, "review", { ...audit, phase: "preview:start" });
              try { close = await this.preview?.(ctx, proposal, run?.scope.task ?? null, signal); request.editorPreview = !!close; }
              catch (error) {
                signal.throwIfAborted();
                this.log(ctx, "review", { ...audit, stage, error: String(error) });
                ctx.ui.notify(editorProblem(request.editor, (error as Error).message), "warning");
              } finally { this.log(ctx, "review", { ...audit, phase: "preview:end", elapsedMs: Math.round(performance.now() - previewStarted), shown: !!request.editorPreview }); }
            }
            signal.throwIfAborted();
            stage = "waiting for your permission decision";
            this.log(ctx, "review", { ...audit, decision: "ask" });
            const promptStarted = performance.now();
            answer = await askPermission(this.pi, ctx, request, this.shell.on && config.options.askPlacement === "overlay", signal,
              () => this.log(ctx, "review", { ...audit, phase: "prompt:rendered", elapsedMs: Math.round(performance.now() - promptStarted) }), this.maxHeight);
            this.log(ctx, "review", { ...audit, answer: answer.kind });
          } finally {
            // Preview cleanup is not authority: a stuck editor must not erase the user's answer.
            if (close) {
              const closeStarted = performance.now();
              this.log(ctx, "review", { ...audit, phase: "preview:closing" });
              void close().then(() => this.log(ctx, "review", { ...audit, phase: "preview:closed", elapsedMs: Math.round(performance.now() - closeStarted) })).catch((error) => {
                this.log(ctx, "review", { ...audit, stage: "closing the editor preview", elapsedMs: Math.round(performance.now() - closeStarted), error: String(error) });
                if (generation === this.generation && !signal.aborted) ctx.ui.notify(`Preview cleanup failed; your decision was kept. ${editorProblem(request.editor, (error as Error).message)}`, "warning");
              });
            }
          }
          stage = "applying your permission decision";
          if (!this.shell.projectReady(ctx.cwd)) throw new ProjectUnavailable();
          signal.throwIfAborted();
          if (answer.kind === "no" || answer.kind === "reason" || answer.kind === "timeout") {
            deniedReason = answer.kind === "reason" ? await this.input?.(ctx, "Why not? The model receives your reason", signal) : undefined;
            signal.throwIfAborted();
            this.record(request, answer.kind === "timeout" ? "timed out (no decision)" : deniedReason?.trim() ? `no: ${deniedReason.trim()}` : "no");
          } else if (answer.kind === "scope") {
            this.addGrants(ctx, run, analysis, answer.both); this.record(request, `${run?.scope.task ? "yes for this task" : "yes until Pi closes"}${answer.both ? " · read + write" : ""}`);
          } else if (answer.kind === "always") {
            const check = analysis.checks.find((check) => check.result.state === "ask");
            if (!check) throw new Error("No permission rule is waiting to be saved.");
            config.saveRule(answer.scope, check.surface, answer.pattern, "allow");
            this.record(request, `always · ${answer.scope === "project" ? "This project" : "Everywhere"} · ${answer.pattern}`);
          } else this.record(request, "yes");
          return answer;
        });
        const answer = run ? await run.waitForInput(decide, this.changed) : await decide();
        signal.throwIfAborted();
        if (answer.kind === "timeout") return blocked("Nobody answered the permission prompt before it timed out.", true);
        if (answer.kind === "no" || answer.kind === "reason") return blocked(deniedReason?.trim() ? `The user declined: ${deniedReason.trim().replace(/\s+/g, " ")}` : "The user declined this operation.");
        if (!this.shell.projectReady(ctx.cwd)) throw new ProjectUnavailable();
        if (proposal) verifyProposal(proposal);
        config.refresh();
        const latest = await analyze(config, event.toolName, input, this.rules(ctx, run));
        if (latest.checks.some((check) => check.result.state === "deny")) return blocked("The permission policy changed while waiting and now denies this operation.");
      }
      signal.throwIfAborted();
      if (generation !== this.generation || callDigest(event.toolName, event.input) !== hash) throw new Error("The request changed while waiting for permission. Ask again.");
      const target = analysis.target;
      const whyNow = this.refusal(ctx.cwd, event.toolName, run);
      if (whyNow) return blocked(whyNow);
      this.log(ctx, "review", { ...audit, decision: "allow" });
      this.receipts.set(event.toolCallId, { tool: event.toolName, input: hash, cwd: ctx.cwd, target: target ?? undefined, proposal, version, signal, run });
      return;
    } catch (error) {
      if (signal.aborted) {
        const abortSources = [lifetime.aborted && "gate-reset", ctx.signal?.aborted && "pi-turn", run?.controller.signal.aborted && "pair-request"].filter((source): source is string => !!source);
        const reason = lifetime.aborted ? "Pair's permission gate was reset before this tool could run. No permission decision was made."
          : ctx.signal?.aborted ? "The Pi turn stopped before this tool could run. No permission decision was made."
          : run?.controller.signal.aborted ? "This Pair request ended or changed before this tool could run. No permission decision was made."
          : "This tool call stopped before permission could be checked. No permission decision was made.";
        return blocked(reason, true, abortSources);
      }
      return blocked(`Permission check failed while ${stage} (not a user denial): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** Evidence only, consumed after assertCall and a successful save; a rule grant has no proposal. */
  reviewed(id: string) { return !!this.receipts.get(id)?.proposal; }
  assertCall(id: string, tool: string, input: unknown, path?: string, content?: string) {
    const receipt = this.receipts.get(id);
    if (!receipt || receipt.tool !== tool || receipt.input !== callDigest(tool, input)) {
      const reason = !receipt ? "missing decision" : receipt.tool !== tool ? "different tool" : "different input";
      throw new Error(`This operation no longer matches its permission decision. Nothing was saved; ask again. (${reason})`);
    }
    receipt.signal.throwIfAborted();
    const why = this.refusal(receipt.cwd, tool, receipt.run); if (why) throw new Error(why);
    if (path !== undefined && receipt.target !== undefined && new PathNormalizer(pathFlavorForPlatform(process.platform), receipt.cwd).forToolPath(tool, path).boundaryValue() !== receipt.target) throw new Error("The file's resolved location changed after permission was checked. Nothing was saved; ask again.");
    if (receipt.version !== undefined && path !== undefined && receipt.version !== fileVersion(receipt.cwd, path)) throw new Error("The file changed after permission was checked. Nothing was saved; read it again and ask again.");
    if (receipt.proposal) verifyProposal(receipt.proposal, path, content);
    return receipt.signal;
  }
  async noticeOther(ctx: ExtensionContext) {
    if (this.coexistenceSeen || !ctx.hasUI) return;
    this.coexistenceSeen = true;
    const signal = this.lifetime.signal;
    const answer = await ctx.ui.select("Pair and pi-permission-system are both loaded, so both can ask. Remove pi-permission-system when using Pair's gate. Take over its rules only, without its ask preferences or authorizers?", ["Keep separate", "Take over rules · Everywhere", ...(ctx.isProjectTrusted() ? ["Take over rules · This project"] : [])], { signal });
    if (signal.aborted || !this.shell.active) return;
    if (answer === "Take over rules · Everywhere" || answer === "Take over rules · This project") this.config(ctx).importRules(answer === "Take over rules · Everywhere" ? "global" : "project");
    this.changed();
  }
}
