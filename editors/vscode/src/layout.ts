export type EditorLayout = { orientation: number; groups: Group[] };
type Group = { size?: number; groups?: Group[] };

/** Native activation expands minimum-width groups and can collapse their vertical siblings. */
export function usableColumns(layout: EditorLayout): void {
	function walk(groups: Group[], orientation: number) {
		if (orientation === 0 && groups.length > 1 && groups.some((group) => (group.size ?? 0) < 260)) {
			throw new Error("Widen the source/Pi editor columns to at least 260 px each before showing locations. Native minimum-sized columns collapse the source/navigator split; no panel/sidebar substitute was opened.");
		}
		for (const group of groups) if (group.groups) walk(group.groups, 1 - orientation);
	}
	walk(layout.groups, layout.orientation);
}

/** Change only the freshly split siblings, never reset unrelated editor groups or restore a saved layout. */
function sizeSiblings(layout: EditorLayout, first: number, second: number, orientation: number, share: number, problem: string): EditorLayout {
	const leaves: { node: Group; parent: Group[]; orientation: number }[] = [];
	function walk(groups: Group[], level: number) {
		for (const node of groups) {
			if (node.groups) walk(node.groups, 1 - level);
			else leaves.push({ node, parent: groups, orientation: level });
		}
	}
	walk(layout.groups, layout.orientation);
	const upper = leaves[first - 1], lower = leaves[second - 1];
	if (!upper || !lower || upper.parent !== lower.parent || upper.orientation !== orientation || second !== first + 1) {
		throw new Error(problem);
	}
	const total = (upper.node.size ?? 1) + (lower.node.size ?? 1);
	upper.node.size = total * (1 - share); lower.node.size = total * share;
	return layout;
}

export function sizeSourcePair(layout: EditorLayout, source: number, navigator: number): EditorLayout {
	return sizeSiblings(layout, source, navigator, 1, 0.35, "Pi Pair cannot place locations below this source group without changing unrelated groups.");
}

/** The fresh Pi terminal column takes 30% of its split with the source column. */
export function sizeTerminalSplit(layout: EditorLayout, source: number, terminal: number): EditorLayout {
	return sizeSiblings(layout, source, terminal, 0, 0.3, "Pi Pair cannot size the terminal column without changing unrelated groups.");
}
