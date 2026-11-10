/** Native auto-hide policy, driven only by user scrolling rather than render/layout changes. */
import { ScrollView } from "@earendil-works/pi-tui";

export class Scrollbar {
	private readonly view = new ScrollView({ render: () => [], invalidate() {} }, { scrollbar: "auto", follow: "none" });
	get visible() { return this.view.isScrollbarVisible; }
	update(total: number, rows: number, redraw: () => void) { this.view.updateLayout(total, rows, redraw); }
	activity() { this.view.setScrollbarActive(true); this.view.setScrollbarActive(false); }
	dispose() { this.view.setScrollbar("hidden"); }
}
