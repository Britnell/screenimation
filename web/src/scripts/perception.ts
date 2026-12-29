// Colours as the eye sees them, with OKLab and OKLCH: https://bottosson.github.io/posts/oklab
// CSS has these too, but only since Chrome 111, and old phones can have an older one. This works everywhere.

export type Rgb = [red: number, green: number, blue: number]; // from 0 to 1
export type Lch = { lightness: number; chroma: number; hue: number }; // the hue is in degrees

// Pure yellow is far lighter than pure blue. This moves every hue towards the same lightness: 0 leaves them as they
// are, and 1 makes them all equal. Light hues move less, because a dark yellow looks brown.
const even = { lightness: 0.73, darkHues: 0.7, lightHues: 0.45 };

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;
const radians = (degrees: number) => (degrees / 180) * Math.PI;

// The pure colour of an ordinary hue, as in HSL.
function pureRgb(hue: number): Rgb {
	const channel = (offset: number) => {
		const position = (offset + wrap(hue) / 60) % 6;
		return 1 - Math.max(0, Math.min(position, 4 - position, 1));
	};
	return [channel(5), channel(3), channel(1)];
}

function toLch(rgb: Rgb): Lch {
	const [red, green, blue] = rgb.map(toLinear);
	const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
	const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
	const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return {
		lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		chroma: Math.hypot(a, b),
		hue: wrap((Math.atan2(b, a) * 180) / Math.PI),
	};
}

// Can be outside of 0 to 1, for colours that a screen can't show.
function toLinearRgb({ lightness, chroma, hue }: Lch): Rgb {
	const a = chroma * Math.cos(radians(hue));
	const b = chroma * Math.sin(radians(hue));
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
}

export const fromLch = (color: Lch) =>
	toLinearRgb(color).map((value) => fromLinear(Math.min(Math.max(value, 0), 1))) as Rgb;

// The most colourful that a screen can show.
export function maxChroma(lightness: number, hue: number) {
	let min = 0;
	let max = 0.4;
	for (let i = 0; i < 12; i++) {
		const chroma = (min + max) / 2;
		const fits = toLinearRgb({ lightness, chroma, hue }).every((value) => value >= 0 && value <= 1);
		if (fits) min = chroma;
		else max = chroma;
	}
	return min;
}

// How different two colours look, apart from their lightness.
export const colorDistance = (one: Lch, other: Lch) =>
	Math.hypot(
		one.chroma * Math.cos(radians(one.hue)) - other.chroma * Math.cos(radians(other.hue)),
		one.chroma * Math.sin(radians(one.hue)) - other.chroma * Math.sin(radians(other.hue)),
	);

// The brightest version of an ordinary hue, with its lightness evened out.
function evenPure(ordinaryHue: number): Lch {
	const { lightness: original, hue } = toLch(pureRgb(ordinaryHue));
	const amount = original < even.lightness ? even.darkHues : even.lightHues;
	const lightness = original + (even.lightness - original) * amount;
	return { lightness, chroma: maxChroma(lightness, hue), hue };
}

// Every ordinary hue, and how different each looks from red, adding up all the steps in between.
const pure = Array.from({ length: 361 }, (_, hue) => evenPure(hue));
const travelled = [0];
for (let i = 1; i <= 360; i++) {
	const [from, to] = [pure[i - 1], pure[i]];
	travelled.push(travelled[i - 1] + Math.hypot(to.lightness - from.lightness, colorDistance(from, to)));
}

// Our hues are positions on a wheel where all steps look the same size (0 to 360, and 0 is red). These turn an ordinary
// hue into a position, only for whole degrees, and back.
export const positionOf = (ordinaryHue: number) => (travelled[ordinaryHue] / travelled[360]) * 360;

function ordinaryHueAt(position: number) {
	const distance = (wrap(position) / 360) * travelled[360];
	const next = Math.max(
		travelled.findIndex((value) => value > distance),
		1,
	);
	return next - 1 + (distance - travelled[next - 1]) / (travelled[next] - travelled[next - 1]);
}

// The lightness of the brightest version of a hue in OKLCH.
export function pureLightness(hue: number) {
	const difference = (color: Lch) => Math.abs(wrap(color.hue - hue + 180) - 180);
	return pure.reduce((best, color) => (difference(color) < difference(best) ? color : best)).lightness;
}

// The lightness of a grey. A colour that's dimmed to this brightness gets darker by the same factor.
export const greyLightness = (brightness: number) => Math.cbrt(toLinear(brightness));
// How far a colour is on its way to white (or grey), from 0 to 1.
export const whiteness = (saturation: number) => Math.max(1 - saturation, 0) ** 1.5;

// The hue is a position on the wheel. Saturation and brightness go from 0 to 1 and work like in HSV, but look about the
// same for every hue.
export function toEvenLch(position: number, saturation: number, brightness: number): Lch {
	const { lightness: pureLight, hue } = evenPure(ordinaryHueAt(position));
	const grey = greyLightness(brightness);
	const lightness = grey * (pureLight + (1 - pureLight) * whiteness(saturation));
	const chroma = Math.min(maxChroma(grey * pureLight, hue) * saturation, maxChroma(lightness, hue));
	return { lightness, chroma, hue };
}
