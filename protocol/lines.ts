/** A final newline ends the last line; an empty document has no presentable lines. */
export const lineCount = (text: string) => text.split("\n").length - (text === "" || text.endsWith("\n") ? 1 : 0);
