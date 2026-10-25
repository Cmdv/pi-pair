import type * as VSCode from "vscode";
import type { Owner } from "../../../protocol/bridge.ts";
import { checkReplyResult, type NoteReply, type ReplyResult } from "../../../protocol/replies.ts";
import type { presentationMethods } from "./presentation.ts";

type Store = ReturnType<typeof presentationMethods>;
export type ReplyInput = Pick<VSCode.InputBox, "title" | "prompt" | "placeholder" | "ignoreFocusOut" | "value" | "busy" | "enabled" | "validationMessage"
	| "onDidChangeValue" | "onDidAccept" | "onDidHide" | "show" | "hide" | "dispose">;
export function replyInputs(vscode: typeof VSCode, store: Store, createInput?: (owner: string, id: string) => Promise<ReplyInput>) {
	const routes = new Map<string, (args: NoteReply) => Promise<ReplyResult>>();
	const drafts = new Map<string, string>();
	let current: { owner: string; id: string; input: ReplyInput } | undefined;
	return {
		connect(owner: Owner, send: (args: NoteReply) => Promise<ReplyResult>) { routes.set(owner.id, send); },
		disconnect(owner: Owner) {
			routes.delete(owner.id);
			if (current?.owner === owner.id) current.input.validationMessage = "This Pi session disconnected. Copy or cancel this retained reply; it will not be redirected.";
		},
		async action(owner: string, id: string, phase: "check" | "check_prompt" | "done" | "undone" | "dismiss") {
			const route = routes.get(owner), entry = store.states.get(owner)?.notes.get(id);
			if (!route || !entry) throw new Error("The note's Pi session is unavailable.");
			try {
				const result = checkReplyResult(await route({ phase, plan: entry.plan ?? null, note: id }));
				if (!result.ok) throw new Error(result.error);
				if (phase !== "check_prompt") store.warn(owner, id, "");
			} catch (error) { if (phase !== "check_prompt") store.warn(owner, id, (error as Error).message); throw error; } // A request's check is not this note's.
		},
		async compose(owner: string, id: string) {
			if (current) { current.input.show(); throw new Error("Finish or cancel the existing note reply before opening another."); }
			const route = routes.get(owner);
			if (!route) throw new Error("This Pi backend has not enabled note replies. Restart both integrations after upgrading.");
			const captured = await store.capture(owner, id);
			const prepared = checkReplyResult(await route({ phase: "prepare", plan: captured.entry.plan ?? null, note: id }));
			if (!prepared.ok) { store.warn(owner, id, prepared.error); throw new Error(prepared.error); }
			if (!prepared.token) throw new Error("Pi did not provide a reply identity.");
			if (routes.get(owner) !== route || store.states.get(owner)?.notes.get(id) !== captured.entry) throw new Error("This note/session changed before the reply opened.");
			const key = `${owner}\0${id}`, input = createInput ? await createInput(owner, id) : vscode.window.createInputBox();
			if (current || routes.get(owner) !== route || store.states.get(owner)?.notes.get(id) !== captured.entry) {
				input.dispose();
				throw new Error("The note/session or reply editor changed before this reply opened. Nothing was sent.");
			}
			current = { owner, id, input };
			input.title = "Reply";
			input.prompt = "Includes current code, even unsaved edits. Nothing is saved.";
			input.placeholder = "Write a reply…";
			input.ignoreFocusOut = true; input.value = drafts.get(key) ?? "";
			const subscriptions = [
				input.onDidChangeValue((value) => drafts.set(key, value)),
				input.onDidAccept(async () => {
					if (input.busy) return;
					if (!input.value.trim()) { input.hide(); return; }
					input.busy = true; input.enabled = false;
					try {
						if (routes.get(owner) !== route || store.states.get(owner)?.notes.get(id) !== captured.entry) throw new Error("This note/session was replaced. Reply retained; nothing was sent.");
						const { context } = await store.capture(owner, id);
						const result = checkReplyResult(await route({ phase: "submit", plan: captured.entry.plan ?? null, note: id, token: prepared.token!, text: input.value, context }));
						if (!result.ok) throw new Error(result.error);
						drafts.delete(key);
						if (current?.input === input) input.hide();
					} catch (error) { if (current?.input === input) input.validationMessage = (error as Error).message; }
					finally { if (current?.input === input) { input.busy = false; input.enabled = true; } }
				}),
				input.onDidHide(() => {
					if (current?.input === input) current = undefined;
					for (const subscription of subscriptions) subscription.dispose(); input.dispose();
				}),
			];
			input.show();
		},
		dispose() { current?.input.hide(); routes.clear(); drafts.clear(); },
	};
}
