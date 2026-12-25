// Random variations of one central hue, shared by all patterns.

export type Color = { hue: number; saturation: number; lightness: number };

const hueRange = 15; // degrees either way
const middleLightness = 0.5; // 0 is black, 0.5 the pure colour, 1 white
const lightnessRange = 0.15; // so from 0.35 to 0.65
// Smallest difference from the previous colour, so the change is always visible.
const minHueStep = 9;
const minLightnessStep = 0.1;

export const random = (min: number, max: number) => min + Math.random() * (max - min);

const hueDistance = (a: number, b: number) => {
	const difference = Math.abs(a - b) % 360;
	return Math.min(difference, 360 - difference);
};

export const baseColor = (hue: number): Color => ({ hue, saturation: 0.8, lightness: middleLightness });

// A random variation of the hue that's clearly different from the previous colour.
export function colorVariation(hue: number, previous = baseColor(hue)): Color {
	let next: number;
	do next = (hue + random(-hueRange, hueRange) + 360) % 360;
	while (hueDistance(next, previous.hue) < minHueStep);
	let lightness: number;
	do lightness = middleLightness + random(-lightnessRange, lightnessRange);
	while (Math.abs(lightness - previous.lightness) < minLightnessStep);
	return { hue: next, saturation: random(0.7, 0.9), lightness };
}
