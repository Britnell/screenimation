// Gives the menu the colours of the moment, so it looks like a part of the light.
import { palette, shadeOf, toCss } from "../../color";
import { hue } from "../canvas";

const root = document.documentElement;
const listeners: (() => void)[] = [];
export const onTint = (listener: () => void) => listeners.push(listener);

let latest = "";

// Cheap if nothing changed, so it can be called with every frame. Whole degrees, or daylight would make old phones paint
// the menu again all the time.
export function updateTint() {
	const rounded = Math.round(hue);
	const colors = palette(rounded);
	const key = Object.values(colors).join();
	if (key === latest) return;
	latest = key;

	const { saturation } = shadeOf(rounded, 0.5); // low in the white part of daylight
	const mix = (amount: number, brightness: number, alpha = 1) =>
		toCss({ hue: rounded, saturation: saturation * amount, brightness }, alpha);
	const values = {
		darkest: colors.darkest,
		darker: colors.darker,
		base: colors.base,
		lighter: colors.lighter,
		lightest: colors.lightest,
		accent: colors.accent,
		panel: mix(0.6, 0.09, 0.9),
		"panel-solid": mix(0.6, 0.1),
		glow: mix(1, 0.8, 0.24), // the light of the animation, falling on the edge of the menu
		field: mix(0.35, 1, 0.1),
		"field-strong": mix(0.35, 1, 0.2),
		text: mix(0.06, 0.98),
		soft: mix(0.16, 0.95, 0.66),
		ink: mix(0.9, 0.1), // on top of light colours
	};
	for (const [name, value] of Object.entries(values)) root.style.setProperty(`--${name}`, value);
	listeners.forEach((listener) => listener());
}
