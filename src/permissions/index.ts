import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { PathNormalizer } from "./path/path-normalizer.ts";
import { contentText } from "../core/conversation.ts";
import type { Run } from "../run.ts";
import type { Shell } from "../shell.ts";
import { pathFlavorForPlatform } from "./path/path-flavor.ts";
import { surfaceFamilyMembers } from "./access-intent/path-surfaces.ts";
import { analyze, type Analysis } from "./analyze.ts";
import { PermissionConfig, type ConfigScope, type PermissionRule } from "./config/store.ts";
import { askPermission, type PermissionAnswer, type PermissionRequest } from "./prompt.ts";
import { fileVersion, inputDigest, propose, verifyProposal, type Proposal } from "./proposal.ts";
import type { Rule, Ruleset } from "./policy/rule.ts";
import { READ_TOOLS, PAIR_TOOLS, refusal, nativeChat } from "./authority.ts";
import { fileOperations, requireReadVersion } from "./files.ts";

export const PERMISSION_ENTRY = "pair-permission";
type Receipt = { input: string; cwd: string; target?: string; proposal?: Proposal; version?: string; tool: string; signal: AbortSignal; run?: Run };
type Waiting = { request: PermissionRequest; signal: AbortSignal; run: () => Promise<PermissionAnswer>; resolve: (answer: PermissionAnswer) => void; reject: (error: unknown) => void };

/** The single always-loaded authorization owner: request authority, policy, diff decisions and final execution checks. */
export class Permissions {
  private readonly pi: ExtensionAPI;
  private readonly shell: Shell;
  private readonly agentDir: string;
  private store?: PermissionConfig;
  private readonly receipts = new Map<string, Receipt>();
  private readonly grants = new Map<string, Ruleset>();
  private readonly waiting: Waiting[] = [];
  private lifetime = new AbortController();
  private showing = false;
  private generation = 0;
  private input?: (ctx: ExtensionContext, label: string, signal: AbortSignal) => Promise<string | undefined>;
  private preview?: (ctx: ExtensionContext, proposal: Proposal, task: string | null, signal: AbortSignal) => Promise<() => Promise<void>>;
  private coexistenceSeen = false;
  private readonly unavailableSeen = new Set<string>();
  private loadout?: string[];
  changed = () => {};
  get count() { return this.waiting.length; }
  get home() { return this.waiting[0]?.request.home; }
  get compatibility() {
    const run = this.shell.runs.serving ?? this.shell.runs.pending[0];
    if (!run || nativeChat(run)) return undefined;
    return this.unavailableSeen.size ? `Pair compatibility warning\n\nPair's permission boundary keeps these other extension tools unavailable: ${[...this.unavailableSeen].join(", ")}.\n\nTask-scoped requests cannot use features that depend on these tools. Talk retains ordinary Pi's tools. This warning does not change any permission rules.` : undefined;
  }

  constructor(pi: ExtensionAPI, shell: Shell, agentDir = getAgentDir()) { this.pi = pi; this.shell = shell; this.agentDir = agentDir; }
  connect(ui: { input: NonNullable<Permissions["input"]>; preview: NonNullable<Permissions["preview"]> }) { this.input = ui.input; this.preview = ui.preview; }
  config(ctx: ExtensionContext): PermissionConfig {
    if (!this.store || this.store.cwd !== ctx.cwd || this.store.trusted !== ctx.isProjectTrusted()) this.store = new PermissionConfig(this.agentDir, ctx.cwd, ctx.isProjectTrusted());
    return this.store;
  }
  private origin(name: string) { return this.pi.getAllTools().find((tool) => tool.name === name)?.sourceInfo; }
  private contextTool(name: string) {
    const source = this.origin(name)?.source;
    return ["compress", "decompress", "search_context", "acp_status"].includes(name)
      && !!source && (source === "npm:billion-context" || source.startsWith("npm:billion-context@"));
  }
  private kept(name: string) {
    const info = this.origin(name);
    return !!info && (info.source === "npm:pi-web-access" || info.path.split(/[\\/]/).includes("pi-web-access") || this.contextTool(name));
  }
  private supported(name: string) {
    const origin = this.origin(name), own = this.origin("pair_ask");
    return !!own?.path && origin?.path === own.path && (PAIR_TOOLS.includes(name) || [...READ_TOOLS, "edit", "write", "bash"].includes(name))
      || ["grep", "find", "ls", "bash"].includes(name) && origin?.source === "builtin" || this.kept(name);
  }
  refusal(cwd: string, tool: string, run: Run | undefined) {
    if (!run && !this.shell.on) return undefined;
    if (!nativeChat(run) && !this.supported(tool)) return `${tool} is not available for this Pair request.`;
    if (this.contextTool(tool)) return run && !run.open ? "This request has ended; send another message before managing its context." : undefined;
    return refusal(run, tool, this.shell.settings(cwd).driver, tool === "bash" || this.kept(tool));
  }
  requireRun(cwd: string, id: string, tool: string): Run {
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
    if (!shell.on && !run) { pi.setActiveTools(this.loadout ?? shell.tools ?? pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name))); this.loadout = undefined; return; }
    this.loadout ??= shell.tools ?? pi.getActiveTools().filter((name) => !PAIR_TOOLS.includes(name));
    if (!shell.tools) { shell.tools = this.loadout; shell.persist(); }
    if (!run || nativeChat(run)) { pi.setActiveTools(this.loadout); return; }
    const wanted = [...READ_TOOLS, "bash", ...[...this.loadout, ...pi.getActiveTools()].filter((name) => this.kept(name))], purpose = run?.purpose ?? "ordinary";
    if (purpose !== "progress") wanted.push("pair_ask");
    if (run?.scope.subject?.startsWith("plan:")) wanted.push("pair_read_task");
    if (purpose === "plan") wanted.push("pair_plan_write");
    if (["work", "guide", "feedback"].includes(purpose) || run?.scope.note) wanted.push("pair_note");
    if (purpose === "work" && shell.settings(ctx.cwd).driver === "model") wanted.push("edit", "write", "pair_report");
    pi.setActiveTools(wanted.filter((name) => this.supported(name)));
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
    if (clearSession) { this.store = undefined; this.grants.clear(); this.unavailableSeen.clear(); }
    this.receipts.clear(); this.loadout = undefined; this.showing = false; this.changed();
  }
  release(id: string) { this.receipts.delete(id); }
  async readInput(ctx: ExtensionContext, label: string) {
    const signal = this.lifetime.signal, value = await this.input?.(ctx, label, signal);
    signal.throwIfAborted(); return value;
  }
  private scope(ctx: ExtensionContext, run?: Run) { return run?.scope.subject && run.scope.task ? `task:${run.scope.subject}:${run.scope.task}` : `session:${ctx.sessionManager.getSessionId()}`; }
  private rules(ctx: ExtensionContext, run?: Run) { return [...(this.grants.get(`session:${ctx.sessionManager.getSessionId()}`) ?? []), ...(run?.scope.task ? this.grants.get(this.scope(ctx, run)) ?? [] : [])]; }
  private addGrants(ctx: ExtensionContext, run: Run | undefined, analysis: Analysis) {
    const key = this.scope(ctx, run), rules = this.grants.get(key) ?? [];
    for (const check of analysis.checks.filter((check) => check.result.state === "ask")) for (const surface of surfaceFamilyMembers(check.surface) ?? [check.surface]) for (const pattern of check.patterns) {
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
    return new Promise((resolve, reject) => { this.waiting.push({ request, signal, run, resolve, reject }); this.changed(); void this.pump(); });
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
      if (generation === this.generation) { this.waiting.shift(); this.showing = false; this.changed(); void this.pump(); }
    }
  }
  async authorize(event: ToolCallEvent, ctx: ExtensionContext, run = this.shell.runs.ownerOf(event.toolCallId)): Promise<{ block: true; reason: string } | undefined> {
    const generation = this.generation;
    const signal = AbortSignal.any([this.lifetime.signal, ...(ctx.signal ? [ctx.signal] : []), ...(run ? [run.controller.signal] : [])]);
    try {
      signal.throwIfAborted();
      const why = this.refusal(ctx.cwd, event.toolName, run);
      if (why) return { block: true, reason: why };
      const input: Record<string, unknown> = structuredClone(event.input);
      if ((run || this.shell.on) && !nativeChat(run) && this.contextTool(event.toolName) && event.toolName === "decompress" && typeof input.toFile === "string" && input.toFile.trim()) {
        return { block: true, reason: "ACP file export is unavailable in Pair task requests; omit toFile to restore into context." };
      }
      const hash = inputDigest(input), config = this.config(ctx); config.refresh();
      const analysis = await analyze(config, event.toolName, input, this.rules(ctx, run));
      signal.throwIfAborted();
      const options = config.options, file = event.toolName === "edit" || event.toolName === "write";
      const review = file && (options.yolo === "diffs" || options.yolo === "off" && options.reviewEdits);
      const denied = analysis.checks.find((check) => check.result.state === "deny");
      // Diff-first review is an explicit, one-call user decision, not a standing rule grant.
      if (denied && !review) return { block: true, reason: `Permission denied: ${denied.surface} · ${denied.result.reason ?? denied.result.matchedPattern ?? "configured rule"}.` };
      if (run && !nativeChat(run) && event.toolName === "write" && analysis.target) requireReadVersion(run, analysis.target, String(input.path));
      const version = file && !review ? fileVersion(ctx.cwd, String(input.path)) : undefined;
      const needsAsk = review || options.yolo === "off" && analysis.checks.some((check) => check.result.state === "ask");
      let proposal: Proposal | undefined;
      if (needsAsk) {
        if (!ctx.hasUI) return { block: true, reason: "Permission requires an interactive decision; no interactive UI is available." };
        if (review) {
          await this.shell.editor.requireSaved([String(input.path), analysis.target!], "The proposed file");
          proposal = await propose(ctx.cwd, event.toolName as "edit" | "write", input, signal);
          if (pathFlavorForPlatform(process.platform).fold(proposal.target) !== analysis.target) throw new Error("The file's location changed while preparing permission. Ask again.");
        }
        const request: PermissionRequest = { tool: event.toolName, what: String(input.command ?? input.path ?? event.toolName), home: run ? `${run.home.label}${run.scope.task && !run.home.key.startsWith("task:") ? ` · Task ${run.scope.task}` : ""}` : "Pi · this session", task: !!run?.scope.task,
          why: this.why(ctx), input, checks: analysis.checks, parts: analysis.parts, proposal, trusted: ctx.isProjectTrusted(), count: () => this.waiting.length,
          destinations: { global: config.path("global"), project: config.path("project") }, issues: config.issues };
        let deniedReason: string | undefined;
        const answer = await this.enqueue(request, signal, async () => {
          signal.throwIfAborted();
          if (proposal) verifyProposal(proposal);
          let close: (() => Promise<void>) | undefined;
          let answer: PermissionAnswer;
          try {
            if (proposal) close = await this.preview?.(ctx, proposal, run?.scope.task ?? null, signal);
            signal.throwIfAborted();
            answer = await askPermission(this.pi, ctx, request, this.shell.on && config.options.askPlacement === "overlay", signal);
          } finally { await close?.(); }
          signal.throwIfAborted();
          if (answer.kind === "no" || answer.kind === "reason") {
            deniedReason = answer.kind === "reason" ? await this.input?.(ctx, "Why not? The model receives your reason", signal) : undefined;
            signal.throwIfAborted();
            this.record(request, deniedReason?.trim() ? `no: ${deniedReason.trim()}` : "no");
          } else if (answer.kind === "scope") {
            this.addGrants(ctx, run, analysis); this.record(request, `yes for this ${run?.scope.task ? "task" : "session"}`);
          } else if (answer.kind === "always") {
            const check = analysis.checks.find((check) => check.result.state === "ask");
            if (!check) throw new Error("No permission rule is waiting to be saved.");
            config.saveRule(answer.scope, check.surface, answer.pattern, "allow");
            this.record(request, `always · ${answer.scope === "project" ? "this directory" : "global"} · ${answer.pattern}`);
          } else this.record(request, "yes");
          return answer;
        });
        signal.throwIfAborted();
        if (answer.kind === "no" || answer.kind === "reason") return { block: true, reason: deniedReason?.trim() ? `The user declined: ${deniedReason.trim().replace(/\s+/g, " ")}` : "The user declined this operation." };
        if (proposal) verifyProposal(proposal);
        config.refresh();
        if (!review) {
          const latest = await analyze(config, event.toolName, input, this.rules(ctx, run));
          if (latest.checks.some((check) => check.result.state === "deny")) return { block: true, reason: "The permission policy changed while waiting and now denies this operation." };
        }
      }
      signal.throwIfAborted();
      if (generation !== this.generation || inputDigest(event.input) !== hash) throw new Error("The request changed while waiting for permission. Ask again.");
      const target = analysis.target;
      const whyNow = this.refusal(ctx.cwd, event.toolName, run);
      if (whyNow) return { block: true, reason: whyNow };
      this.receipts.set(event.toolCallId, { tool: event.toolName, input: hash, cwd: ctx.cwd, target: target ?? undefined, proposal, version, signal, run });
      return;
    } catch (error) {
      return { block: true, reason: signal.aborted ? "The permission request was cancelled." : `Permission check blocked this operation: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  assertCall(id: string, tool: string, input: unknown, path?: string, content?: string) {
    const receipt = this.receipts.get(id);
    if (!receipt || receipt.tool !== tool || receipt.input !== inputDigest(input)) throw new Error("This operation no longer matches its permission decision. Nothing was saved; ask again.");
    receipt.signal.throwIfAborted();
    const why = this.refusal(receipt.cwd, tool, receipt.run); if (why) throw new Error(why);
    if (path !== undefined && receipt.target !== undefined && new PathNormalizer(pathFlavorForPlatform(process.platform), receipt.cwd).forToolPath(tool, path).boundaryValue() !== receipt.target) throw new Error("The file's resolved location changed after permission was checked. Nothing was saved; ask again.");
    if (receipt.version !== undefined && path !== undefined && receipt.version !== fileVersion(receipt.cwd, path)) throw new Error("The file changed after permission was checked. Nothing was saved; read it again and ask again.");
    if (receipt.proposal) verifyProposal(receipt.proposal, path, content);
    return receipt.signal;
  }
  noticeUnavailable(ctx: ExtensionContext) {
    const run = this.shell.runs.serving ?? this.shell.runs.pending[0];
    if (!ctx.hasUI || !run || nativeChat(run)) return;
    const tools = this.pi.getAllTools().filter(({ name, sourceInfo }) => sourceInfo.source !== "builtin" && !this.supported(name) && !this.unavailableSeen.has(name)).map(({ name }) => name);
    if (!tools.length) return;
    for (const name of tools) this.unavailableSeen.add(name);
    ctx.ui.notify(this.compatibility!, "warning");
    this.changed();
  }
  async noticeOther(ctx: ExtensionContext) {
    if (this.coexistenceSeen || !ctx.hasUI) return;
    this.coexistenceSeen = true;
    const answer = await ctx.ui.select("Pair and pi-permission-system are both loaded, so both can ask. Remove pi-permission-system when using Pair's gate. Take over its rules (not its yolo/authorizer settings)?", ["Keep separate", "Take over global rules", ...(ctx.isProjectTrusted() ? ["Take over this directory's rules"] : [])]);
    if (answer?.startsWith("Take over")) this.config(ctx).importRules(answer.includes("global") ? "global" : "project");
    this.changed();
  }
}
