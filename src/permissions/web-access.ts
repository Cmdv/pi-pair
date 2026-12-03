/** Recognize the installed pi-web-access research tools without admitting arbitrary extensions. */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const defaults = { webSearch: "web_search", sourceCheck: "source_check", fetchContent: "fetch_content", getSearchContent: "get_search_content" } as const;

// Match the extension's config lookup, including its XDG and legacy locations.
function configPath(): string {
	if (process.env.PI_CODING_AGENT_DIR) return join(process.env.PI_CODING_AGENT_DIR, "web-search.json");
	const home = homedir(), legacy = join(home, ".pi", "web-search.json");
	if (process.env.XDG_CONFIG_HOME) {
		const xdg = join(process.env.XDG_CONFIG_HOME, "pi", "web-search.json");
		return existsSync(xdg) || !existsSync(legacy) ? xdg : legacy;
	}
	const agent = join(home, ".pi", "agent", "web-search.json");
	return existsSync(agent) || !existsSync(legacy) ? agent : legacy;
}

function names(): Set<string> {
	const resolved: Record<keyof typeof defaults, string> = { ...defaults };
	try {
		const config = JSON.parse(readFileSync(configPath(), "utf8")) as { toolNames?: Record<string, unknown> };
		for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
			const value = config.toolNames?.[key];
			if (typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value.trim())) resolved[key] = value.trim();
		}
	} catch { /* Missing or invalid configuration never grants additional names. */ }
	return new Set(["web_enable", ...Object.values(resolved)]);
}

export function webResearchTool(pi: ExtensionAPI, tool: string): boolean {
	if (!names().has(tool) || typeof pi.getAllTools !== "function") return false;
	const registered = pi.getAllTools().find((item) => item.name === tool);
	if (!registered?.sourceInfo) return false;
	const source = registered.sourceInfo;
	// Package metadata also handles checkout installs; an explicitly loaded index.ts has its manifest beside it.
	const manifest = source.origin === "package" && source.baseDir ? join(source.baseDir, "package.json") : join(dirname(source.path), "package.json");
	try { return JSON.parse(readFileSync(manifest, "utf8")).name === "pi-web-access"; }
	catch { return false; }
}
