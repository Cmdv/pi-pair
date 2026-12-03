export type EditorLayout = { orientation: number; groups: Group[] };
type Group = { size?: number; groups?: Group[] };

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

/** Give the fresh Pi terminal 35% of its split so Home has room for type and progress columns. */
export function sizeTerminalSplit(layout: EditorLayout, source: number, terminal: number): EditorLayout {
	return sizeSiblings(layout, source, terminal, 0, 0.35, "Pi Pair cannot size the terminal column without changing unrelated groups.");
}
