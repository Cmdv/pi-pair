/** Keep local fields on Pi's clipboard path (native, Wayland, X11 and WSL), without borrowing its editor. */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type ClipboardSource = {
	readClipboardFilePaths(): Promise<string[] | null>;
	readClipboardImage(): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
	readClipboardText(): Promise<string | null>;
};
async function piClipboard(): Promise<ClipboardSource> {
	// Pi does not export its readers publicly. Isolate the pinned host's internal-module bridge here.
	const entry = import.meta.resolve("@earendil-works/pi-coding-agent");
	const [clipboard, images] = await Promise.all([
		import(new URL("utils/clipboard.js", entry).href),
		import(new URL("utils/clipboard-image.js", entry).href),
	]);
	return { readClipboardFilePaths: clipboard.readClipboardFilePaths, readClipboardImage: images.readClipboardImage, readClipboardText: clipboard.readClipboardText };
}

/** Images remain in the temp directory after submission, just like images pasted into Pi's prompt. */
export async function readClipboardPaste(source?: ClipboardSource): Promise<string | undefined> {
	source ??= await piClipboard();
	const paths = await source.readClipboardFilePaths();
	if (paths?.length) {
		if (paths.some((path) => /\p{Cc}/u.test(path))) throw new Error("Clipboard file path contains control characters");
		return paths.join("\n");
	}
	const image = await source.readClipboardImage();
	if (image) {
		const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
		const ext = extensions[image.mimeType];
		if (!ext) throw new Error(`Unsupported clipboard image type: ${image.mimeType}`);
		const path = join(tmpdir(), `pi-pair-clipboard-${randomUUID()}.${ext}`);
		await writeFile(path, image.bytes, { mode: 0o600, flag: "wx" });
		return path;
	}
	return await source.readClipboardText() || undefined;
}

export const clipboard = { read: readClipboardPaste };
