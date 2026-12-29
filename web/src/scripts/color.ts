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
let tone = { saturation: 1 };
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

// The accent is always this far from the hue, so red gets a warm yellow and every other hue its own neighbour.
const accentOffset = 28; // degrees
// Fully saturated, because a darker yellow looks muddy otherwise.
const accentOf = (hue: number, brightness: number): Color => ({
	hue: hue + accentOffset,
	saturation: tone.saturation,
	brightness,
});

// The fixed colours that patterns draw with, as CSS colours. Mostly the hue itself, from dark to light.
// The accent has a slightly different hue. Use it for small parts, so the room keeps one main colour.
export function palette(hue: number) {
	return {
		darkest: toCss({ ...shadeOf(hue, 0), brightness: 0.45 }),
		dark: toCss({ ...shadeOf(hue, 0), brightness: 0.57 }), // for backgrounds that darkest still shows up on
		darker: toCss(shadeOf(hue, 0.25)),
		base: toCss(shadeOf(hue, 0.5)),
		lighter: toCss(shadeOf(hue, 0.75)),
		lightest: toCss({ ...shadeOf(hue, 1), saturation: 0.5 * tone.saturation }),
		accent: toCss(accentOf(hue, 0.92)),
		accentDarker: toCss(accentOf(hue, 0.78)),
	};
}
