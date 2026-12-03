/** Application workspace API. Views use workspace/queries; mutations stay explicit in commands and runtime. */
export * from "./workspace/queries.ts";
export { repository, useGlobalProject } from "./workspace/connection.ts";
export * from "./workspace/commands.ts";
export * from "./workspace/delta.ts";
