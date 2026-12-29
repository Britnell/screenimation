// Random variations of one central hue, shared by all patterns.

import {
	colorDistance,
	fromLch,
	greyLightness,
	maxChroma,
	pureLightness,
	toEvenLch,
	whiteness,
	type Lch,
} from "./perception";

// The hue is a position on a wheel where equal steps look equally different, and the same brightness looks about as
// light for every hue, see perception.ts. CSS and Paper.js don't work like that, so always draw with toCss.
export type Color = { hue: number; saturation: number; brightness: number };

// The only random part of a colour is its shade, from 0 (dark) to 1 (light). Everything else
// follows from it, so there's never a dark colour with low saturation, which looks muddy.
const dark = { hueShift: 0, saturation: 1, brightness: 0.65 };
const light = { hueShift: 5, saturation: 0.75, brightness: 1 }; // the shift turns red slightly orange
// Smallest difference from the previous colour, so the change is always visible.
const minBrightnessStep = 0.1;

export const random = (min: number, max: number) => min + Math.random() * (max - min);

// Applies to every colour, on top of the hue. Set by the canvas, from the colour mode.
let tone = { saturation: 1 };
export const setTone = (value: typeof tone) => (tone = value);

export function shadeOf(hue: number, shade: number, toneSaturation = tone.saturation): Color {
	const mix = (from: number, to: number) => from + (to - from) * shade;
	return {
		hue: (((hue + mix(dark.hueShift, light.hueShift)) % 360) + 360) % 360,
		saturation: mix(dark.saturation, light.saturation) * toneSaturation, // lower for the whites of daylight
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

const lchToCss = (color: Lch) =>
	`rgb(${fromLch(color)
		.map((channel) => Math.round(channel * 255))
		.join(", ")})`;

// For drawing, also with Paper.js. Remembers its results, as some patterns ask for the same ones with every frame.
const cssColors = new Map<string, string>();
export function toCss({ hue, saturation, brightness }: Color) {
	const key = `${hue} ${saturation} ${brightness}`;
	let css = cssColors.get(key);
	if (css === undefined) {
		css = lchToCss(toEvenLch(hue, saturation, brightness));
		if (cssColors.size >= 200) cssColors.clear();
		cssColors.set(key, css);
	}
	return css;
}

// The accent is a neighbour of the base colour. Its hue turns until it looks different enough. That takes a larger turn
// for pale colours such as teal than for strong ones such as purple.
const accentTurn = { min: 32, max: 52 }; // degrees in OKLCH
const accentDistance = 0.12; // how different it has to look, in OKLab
// It's about as light as the base colour. It may differ this much where that makes it more colourful.
const accentLightness = { below: 0.08, above: 0.04 };

function accentOf(hue: number, darken = 1) {
	const base = shadeOf(hue, 0.5, 1);
	const near = toEvenLch(base.hue, base.saturation, base.brightness);
	const grey = greyLightness(base.brightness);
	const turned = (turn: number): Lch => {
		const accentHue = near.hue + turn;
		const difference = grey * pureLightness(accentHue) - near.lightness;
		const { below, above } = accentLightness;
		const lightness = near.lightness + Math.min(Math.max(difference, -below), above);
		return { lightness, chroma: maxChroma(lightness, accentHue), hue: accentHue };
	};
	let turn = accentTurn.min;
	let accent = turned(turn);
	while (turn < accentTurn.max && colorDistance(near, accent) < accentDistance) accent = turned(++turn);

	// Fades to white along with the other colours.
	const lightness = (accent.lightness + (grey - accent.lightness) * whiteness(tone.saturation)) * darken;
	const chroma = Math.min(accent.chroma * tone.saturation, maxChroma(lightness, accent.hue));
	return lchToCss({ lightness, chroma, hue: accent.hue });
}

// Keeps the latest one, as patterns ask for it with every frame.
let latest: { key: string; colors: ReturnType<typeof createPalette> } | null = null;
export function palette(hue: number) {
	const key = `${hue} ${tone.saturation}`;
	if (latest?.key !== key) latest = { key, colors: createPalette(hue) };
	return latest.colors;
}

// The fixed colours that patterns draw with, as CSS colours. Mostly the hue itself, from dark to light.
// The accent has a slightly different hue. Use it for small parts, so the room keeps one main colour.
function createPalette(hue: number) {
	return {
		darkest: toCss({ ...shadeOf(hue, 0), brightness: 0.45 }),
		dark: toCss({ ...shadeOf(hue, 0), brightness: 0.57 }), // for backgrounds that darkest still shows up on
		darker: toCss(shadeOf(hue, 0.25)),
		base: toCss(shadeOf(hue, 0.5)),
		lighter: toCss(shadeOf(hue, 0.75)),
		lightest: toCss({ ...shadeOf(hue, 1), saturation: 0.5 * tone.saturation }),
		accent: accentOf(hue),
		accentDarker: accentOf(hue, 0.88),
	};
}
