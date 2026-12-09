/** Pair's quiet surfaces are independent of Pi's message/selection hues. */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { rgbColor } from "@earendil-works/pi-tui";

const rgb = (hex: number) => rgbColor(hex >> 16, hex >> 8 & 255, hex & 255);
const dark = {
	/** Page identity never replaces focus, selection, message or status colours. */
	pages: { home: rgb(0xa3adba), plans: rgb(0x91a6da), work: rgb(0x74c7b8), pi: rgb(0x63c9de), settings: rgb(0xc4b19b), learning: rgb(0xbea2e8) },
	button: rgb(0x353b43), chip: rgb(0x3f4652), chipAlt: rgb(0x353c47), chipFocus: rgb(0x56606e), danger: rgb(0xea7f81), focus: rgb(0x41474f), buttonText: rgb(0xc4c9d0), edge: rgb(0x87919e), focusBorder: rgb(0x63c9de),
	notice: rgb(0x8f6fd6), noticeDestination: rgb(0x190d2c), key: rgb(0xf0646e), surface: rgb(0x2f343c), card: rgb(0x393f47),
	/** Home's ● Paused: a dim yellow, quieter than amber focus and Ready for review. */ paused: rgb(0xb3a05a), taskGreen: rgb(0x68b78d),
	ready: { bg: rgb(0x2f5d40), fg: rgb(0xf0fff1), key: rgb(0xffd678) },
	list: { stripe: rgb(0x333840) },
	review: { heading: rgb(0x343b47), focus: rgb(0x3e3b35) },
	/** Behind a task's paragraphs the model just changed: a lighter green than your messages' header. */ changed: rgb(0x557a58),
	control: { bg: rgb(0x2b3545), selected: rgb(0x193c4d), border: rgb(0x64748b), selection: rgb(0x86cee9), focus: rgb(0xf3c98b), text: rgb(0xe8eef8), description: rgb(0xafbdcf) },
	you: { bg: rgb(0x426344), body: rgb(0x2a322e), fg: rgb(0xe0efda), edge: rgb(0x8daf80) },
	model: { bg: rgb(0x3e4d7a), body: rgb(0x303747), fg: rgb(0xe0e7fc), edge: rgb(0x91a6da) },
	warning: { bg: rgb(0x786323), body: rgb(0x333027), fg: rgb(0xffedaa), edge: rgb(0xd9bc5b) },
	failure: { bg: rgb(0x7a343d), body: rgb(0x332b30), fg: rgb(0xffe0df), edge: rgb(0xeaa09c) },
};
const light: typeof dark = {
	pages: { home: rgb(0x596675), plans: rgb(0x526ca6), work: rgb(0x227568), pi: rgb(0x087f9c), settings: rgb(0x7a6450), learning: rgb(0x8056a6) },
	button: rgb(0xe4e7ea), chip: rgb(0xdde2e8), chipAlt: rgb(0xe8ecf0), chipFocus: rgb(0xc6cfda), danger: rgb(0xc8253d), focus: rgb(0xd6dce2), buttonText: rgb(0x39414a), edge: rgb(0x6d7885), focusBorder: rgb(0x087f9c),
	notice: rgb(0x6b4fb0), noticeDestination: rgb(0xffe9a8), key: rgb(0xc8323f), surface: rgb(0xf0f2f4), card: rgb(0xe3e7eb), changed: rgb(0xe4efde), paused: rgb(0x8a7a3a), taskGreen: rgb(0x28734a),
	ready: { bg: rgb(0xc8e8cb), fg: rgb(0x20492a), key: rgb(0x6e3100) },
	list: { stripe: rgb(0xe9edf0) },
	review: { heading: rgb(0xe3e7eb), focus: rgb(0xf2eadb) },
	control: { bg: rgb(0xe8edf4), selected: rgb(0xdceff7), border: rgb(0x7c8a9e), selection: rgb(0x176587), focus: rgb(0x93600b), text: rgb(0x263547), description: rgb(0x52647b) },
	you: { bg: rgb(0xcddfc5), body: rgb(0xf1f4f0), fg: rgb(0x315332), edge: rgb(0x608a56) },
	model: { bg: rgb(0xd3dbf4), body: rgb(0xe9edf5), fg: rgb(0x334e7f), edge: rgb(0x697fb2) },
	warning: { bg: rgb(0xf5de8e), body: rgb(0xf7f4ec), fg: rgb(0x58420c), edge: rgb(0xad7f18) },
	failure: { bg: rgb(0xf1c6c9), body: rgb(0xf7f0f1), fg: rgb(0x792d36), edge: rgb(0xbf5961) },
};

export type PageColour = keyof typeof dark.pages;

/** Read the current appearance each time, including live system-theme changes. */
export const paletteFor = (theme: Theme) => theme.appearance === "light" ? light : dark;
