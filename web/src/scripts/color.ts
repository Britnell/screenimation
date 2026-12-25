// Random variations of one central hue, shared by all patterns.

export type Color = { hue: number; saturation: number; brightness: number };

// The only random part of a colour is its shade, from 0 (dark) to 1 (light). Everything else
// follows from it, so there's never a dark colour with low saturation, which looks muddy.
const dark = { hueShift: 0, saturation: 1, brightness: 0.65 };
const light = { hueShift: 8, saturation: 0.75, brightness: 1 }; // the shift turns red slightly orange
// Smallest difference from the previous colour, so the change is always visible.
const minBrightnessStep = 0.1;

export const random = (min: number, max: number) => min + Math.random() * (max - min);

export function shadeOf(hue: number, shade: number): Color {
	const mix = (from: number, to: number) => from + (to - from) * shade;
	return {
		hue: (hue + mix(dark.hueShift, light.hueShift)) % 360,
		saturation: mix(dark.saturation, light.saturation),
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
