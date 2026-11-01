import * as vscode from "vscode";
import { activateCompanion } from "./companion.ts";

export function activate(context: vscode.ExtensionContext): void {
	activateCompanion(vscode, context);
}
