// The colour: your own, from the wheel, or daylight.
import { toCss } from "../../color";
import { changeSettings, hue, onChange, serverTime, settings, utcOffset } from "../canvas";
import { daylightAt, localHour } from "../colorModes";
import type { ColorMode } from "../settings";
import { find, findAll } from "./dom";

const section = find("#section-color");
const wheel = find("#wheel");
const thumb = find("#wheel-thumb");
const dayMarker = find("#day-now");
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

// What the wheel and the day look like. Neither ever changes.
const steps = (count: number, color: (at: number) => string) =>
	Array.from({ length: count + 1 }, (_, i) => color(i / count)).join(", ");
wheel.style.background = `conic-gradient(${steps(36, (at) => toCss({ hue: at * 360, saturation: 0.875, brightness: 0.95 }))})`;
find("#day").style.background = `linear-gradient(to right, ${steps(96, (at) => {
	const { hue, saturation, brightness } = daylightAt(Math.min(at * 24, 23.999));
	return toCss({ hue, saturation: saturation * 0.875, brightness });
})})`;

function showSettings() {
	section.classList.toggle("by-daylight", settings.colorMode === "daylight");
	for (const button of modeButtons)
		button.setAttribute("aria-checked", String(button.dataset.mode === settings.colorMode));
}

// Follows what changes by itself. Call this with every frame while the section is open.
let shown = "";
export function tickColor() {
	const time = serverTime();
	const hour = localHour(time, utcOffset);
	const minutes = Math.floor(hour * 60);
	const key = [hue, settings.colorMode, minutes, wheel.clientWidth].join();
	if (key === shown) return;
	shown = key;
	if (settings.colorMode === "daylight") {
		const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
		find("#daylight-now").textContent = `${names.find(([until]) => hour < until)![1]} at ${clock}`;
		dayMarker.style.left = `${(hour / 24) * 100}%`;
		return;
	}
	const radius = wheel.clientWidth / 2 - 22; // the middle of the ring
	thumb.style.transform = `rotate(${hue}deg) translateY(${-radius}px)`;
	wheel.setAttribute("aria-valuenow", String(Math.round(hue)));
}

const chooseHue = (value: number) => changeSettings({ hue: ((Math.round(value) % 360) + 360) % 360 });

// The angle from the top of the wheel, clockwise.
let turning: number | null = null; // the pointer
function turn(event: PointerEvent) {
	const box = wheel.getBoundingClientRect();
	const x = event.clientX - box.left - box.width / 2;
	const y = event.clientY - box.top - box.height / 2;
	chooseHue((Math.atan2(x, -y) * 180) / Math.PI);
}
wheel.addEventListener("pointerdown", (event) => {
	if (turning !== null) return;
	turning = event.pointerId;
	wheel.setPointerCapture(event.pointerId);
	turn(event);
});
wheel.addEventListener("pointermove", (event) => {
	if (event.pointerId === turning) turn(event);
});
wheel.addEventListener("lostpointercapture", () => (turning = null));
wheel.addEventListener("keydown", (event) => {
	const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 15, PageDown: -15 }[event.key];
	if (!step) return;
	event.preventDefault();
	chooseHue(hue + step * (event.shiftKey ? 10 : 1));
});

for (const button of modeButtons) {
	button.addEventListener("click", () => changeSettings({ colorMode: button.dataset.mode as ColorMode }));
}

onChange((change) => {
	if (change === "settings") showSettings();
});
