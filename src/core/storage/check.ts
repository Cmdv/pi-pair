/** Storage row validation compiled once per schema; same answer as `Value.Check`, without re-walking the schema per row. */
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";

const validators = new WeakMap<TSchema, { Check(value: unknown): boolean }>();
export function valid<T extends TSchema>(schema: T, value: unknown): value is Static<T> {
	let validator = validators.get(schema);
	if (!validator) { validator = Compile(schema); validators.set(schema, validator); }
	return validator.Check(value);
}
