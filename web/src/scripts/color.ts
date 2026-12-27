// Random variations of one central hue, shared by all patterns.

export type Color = { hue: number; saturation: number; brightness: number };

// The only random part of a colour is its shade, from 0 (dark) to 1 (light). Everything else
// follows from it, so there's never a dark colour with low saturation, which looks muddy.
const dark = { hueShift: 0, saturation: 1, brightness: 0.65 };
const light = { hueShift: 8, saturation: 0.75, brightness: 1 }; // the shift turns red slightly orange
// Smallest difference from the previous colour, so the change is always visible.
const minBrightnessStep = 0.1;

export const random = (min: number, max: number) => min + Math.random() * (max - min);

// Applies to every colour, on top of the hue. Set by the canvas, from the colour mode.
let tone = { saturation: 1, accent: 40 };
export const setTone = (value: typeof tone) => (tone = value);

export function shadeOf(hue: number, shade: number): Color {
	const mix = (from: number, to: number) => from + (to - from) * shade;
	return {
		hue: (((hue + mix(dark.hueShift, light.hueShift)) % 360) + 360) % 360,
		saturation: mix(dark.saturation, light.saturation) * tone.saturation, // lower for the whites of daylight
		brightness: mix(dark.brightness, light.brightness),
	};
}

export const baseColor = (hue: number) => shadeOf(hue, 0.5);

// Two fixed variants of the base colour, for patterns that look better with few colours.
export const lighterAndDarker = (hue: number) => ({
	lighter: shadeOf(hue, 0.75),
	darker: shadeOf(hue, 0.25),
});

// A random shade of the hue that's clearly darker or lighter than the previous colour.
export function colorVariation(hue: number, previous = baseColor(hue)): Color {
	let next: Color;
	do next = shadeOf(hue, Math.random());
	while (Math.abs(next.brightness - previous.brightness) < minBrightnessStep);
	return next;
}

// Any CSS colour, for drawing without Paper.js. Paper.js accepts them too.
export function toCss({ hue, saturation, brightness }: Color, alpha = 1) {
	const lightness = brightness * (1 - saturation / 2);
	const range = Math.min(lightness, 1 - lightness);
	const hslSaturation = range ? (brightness - lightness) / range : 0;
	const wrapped = ((hue % 360) + 360) % 360;
	return `hsla(${wrapped.toFixed(1)}, ${(hslSaturation * 100).toFixed(1)}%, ${(lightness * 100).toFixed(1)}%, ${alpha})`;
}

// Which way the accent lies from a hue, from -1 to 1. Next to orange and yellow it would be a harsh lime green, so there
// it's on the red side instead. It changes gradually, as the hue can drift.
function accentSide(hue: number) {
	const wrapped = ((hue % 360) + 360) % 360;
	const towards = (from: number, to: number) => Math.min(Math.max((wrapped - from) / (to - from), 0), 1);
	return 1 - 2 * towards(5, 25) + 2 * towards(75, 105);
}

export const accentHue = (hue: number, distance: number) => hue + distance * (distance === 180 ? 1 : accentSide(hue)); // the opposite has no side

// The accent colour at any distance, to compare them in the menu.
export const accentAt = (hue: number, distance: number) => toCss(shadeOf(accentHue(hue, distance), 0.6));

// The fixed colours that patterns draw with, as CSS colours. Mostly the hue itself, from dark to light.
// The accent has a slightly different hue. Use it for small parts, so the room keeps one main colour.
export function palette(hue: number) {
	return {
		darkest: toCss({ ...shadeOf(hue, 0), brightness: 0.45 }),
		darker: toCss(shadeOf(hue, 0.25)),
		base: toCss(shadeOf(hue, 0.5)),
		lighter: toCss(shadeOf(hue, 0.75)),
		lightest: toCss({ ...shadeOf(hue, 1), saturation: 0.5 * tone.saturation }),
		accent: accentAt(hue, tone.accent),
		accentDarker: toCss(shadeOf(accentHue(hue, tone.accent), 0.15)),
	};
}
