// The colour, in the config tab: your own, from the slider, or daylight.
import { toCss } from "../../color";
import { changeSettings, onChange, serverTime, settings, utcOffset } from "../canvas";
import { daylightAt, localHour } from "../colorModes";
import type { ColorMode } from "../settings";
import { find, findAll, setSlider } from "./dom";

const container = find("#color");
const hueSlider = find<HTMLInputElement>("#hue");
const modeButtons = findAll<HTMLButtonElement>("#color-modes button");

// The names of the light during the day, each until the given hour.
const names: [number, string][] = [
	[5, "Deep red"],
	[6.5, "Dawn"],
	[9.5, "Morning blue"],
	[12, "Cool white"],
	[14.5, "Neutral white"],
	[17.5, "Warm white"],
	[20.5, "Orange"],
	[22.5, "Red"],
	[24, "Deep red"],
];

// What the slider and the day look like. Neither ever changes.
const steps = (count: number, step: (at: number) => string) =>
	Array.from({ length: count + 1 }, (_, i) => step(i / count)).join(", ");
// The first and last colour are in the middle of the thumb when it's at the ends.
hueSlider.style.background = `linear-gradient(to right, ${steps(36, (at) => {
	const color = toCss({ hue: at * 359, saturation: 0.875, brightness: 0.95 });
	return `${color} calc(${1.375 - at * 2.75}rem + ${at * 100}%)`;
})})`;
find("#day").style.background = `linear-gradient(to right, ${steps(96, (at) => {
	const { hue, saturation, brightness } = daylightAt(Math.min(at * 24, 23.999));
	return toCss({ hue, saturation: saturation * 0.875, brightness });
})})`;

function showSettings() {
	setSlider(hueSlider, settings.hue);
	container.classList.toggle("by-daylight", settings.colorMode === "daylight");
	for (const button of modeButtons)
		button.setAttribute("aria-checked", String(button.dataset.mode === settings.colorMode));
}

// Follows the time. Call this now and then while the menu is open.
export function tickColor() {
	if (settings.colorMode !== "daylight") return;
	const hour = localHour(serverTime(), utcOffset);
	const minutes = Math.floor(hour * 60);
	const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
	const text = `${names.find(([until]) => hour < until)![1]} at ${clock}`;
	const now = find("#daylight-now");
	if (now.textContent === text) return;
	now.textContent = text;
	find("#day-now").style.left = `${(hour / 24) * 100}%`;
}

hueSlider.addEventListener("input", () => changeSettings({ hue: hueSlider.valueAsNumber }));
for (const button of modeButtons) {
	button.addEventListener("click", () => changeSettings({ colorMode: button.dataset.mode as ColorMode }));
}

onChange((change) => {
	if (change !== "settings") return;
	showSettings();
	tickColor();
});
