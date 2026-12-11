/** Public boundary for the original JavaScript renderer shared with the offline study. */
export type GargantuaTheme = {
	readonly id: string;
	readonly panel: readonly [number, number, number];
	readonly shape: { readonly loop: number; readonly kelvin: number; readonly cooling: number; readonly grade: readonly [number, number, number]; readonly beaming: number; readonly exposure: number; readonly glow: number; readonly haze: number };
};
export const THEMES: readonly GargantuaTheme[];
export function art(theme: GargantuaTheme, width: number, rows: number, time?: number, vivid?: boolean, plain?: boolean): string[];
export function loopOf(theme: GargantuaTheme, vivid?: boolean): number;
export function releaseArt(): void;
