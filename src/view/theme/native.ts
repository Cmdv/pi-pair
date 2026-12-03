/** Apply Pair's shared palette at runtime; never change Pi's saved theme setting. */
import { Theme, type ExtensionUIContext, type ThemeToken } from "@earendil-works/pi-coding-agent";
import { colorToHex } from "@earendil-works/pi-tui";
import { paletteFor } from "./palette.ts";

export function chatTheme(base: Theme): Theme {
	const p = paletteFor(base), light = base.appearance === "light";
	const colors = Object.fromEntries(Object.entries(base.colors).map(([key, value]) => [key, colorToHex(value)])) as Record<ThemeToken, string>;
	const overrides = {
		text: p.model.fg, accent: p.focusBorder, success: light ? p.you.fg : p.you.edge,
		error: light ? p.failure.fg : p.failure.edge, warning: light ? p.warning.fg : p.warning.edge,
		userMessageBg: p.you.body, userMessageText: p.you.fg,
		customMessageBg: p.card, customMessageText: p.buttonText, customMessageLabel: p.buttonText,
		thinkingText: light ? p.model.fg : p.model.edge,
		toolPendingBg: p.button, toolSuccessBg: p.card, toolErrorBg: p.failure.body,
		toolTitle: p.model.fg, toolOutput: p.buttonText,
		toolDiffAdded: p.you.fg, toolDiffRemoved: light ? p.failure.fg : p.failure.edge, toolDiffContext: p.buttonText,
		mdHeading: light ? p.model.fg : p.model.edge,
	};
	for (const [key, value] of Object.entries(overrides)) colors[key as ThemeToken] = colorToHex(value);
	return new Theme(colors, colors, base.getColorMode(), { name: `Pair ${base.appearance}`, appearance: base.appearance });
}

// shortcut: Pi exports a live proxy; use its pinned shared instance until Pi offers a theme snapshot API.
function currentTheme(ui: ExtensionUIContext): Theme {
	const shared = (globalThis as unknown as Record<symbol, Theme | undefined>)[Symbol.for("@earendil-works/pi-coding-agent:theme")];
	return shared?.colors === ui.theme.colors ? shared : ui.theme;
}

export function pairTheme(ui: ExtensionUIContext) {
	let base = currentTheme(ui), applied: Theme | undefined;
	return {
		refresh(enabled: boolean) {
			if (enabled) {
				if (ui.theme.colors === applied?.colors) return;
				base = currentTheme(ui); applied = chatTheme(base);
				// shortcut: Pi pauses custom-theme file watching for runtime themes; remove this limit when Pi offers theme layers.
				ui.setTheme(applied);
			} else if (applied) {
				if (ui.theme.colors === applied.colors) ui.setTheme(base);
				applied = undefined;
			}
		},
	};
}
