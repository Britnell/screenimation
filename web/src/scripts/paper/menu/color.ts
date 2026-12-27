// The colour: your own, daylight or drift. The wheel shows the hue of this moment in all of them but daylight.
import { accentAt, accentHue, toCss } from "../../color";
import { changeSettings, hue, onChange, serverTime, settings, utcOffset } from "../canvas";
import { daylightAt, localHour } from "../colorModes";
import type { ColorMode, Settings } from "../settings";
import { find, findAll } from "./dom";
import { onTint } from "./tint";

const section = find("#section-color");
const wheel = find("#wheel");
const thumb = find("#wheel-thumb");
const accentDot = find("#wheel-accent");
const dayMarker = find("#day-now");
const modeButtons = findAll<HTMLButtonElement>("#color-modes button");
const accentButtons = findAll<HTMLButtonElement>("#accents button");

const hints: Record<ColorMode, string> = {
	custom: "",
	daylight: "",
	drift: "Slowly through all colours, once around in 25 minutes.",
};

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
	for (const button of modeButtons) check(button, button.dataset.mode === settings.colorMode);
	for (const button of accentButtons) check(button, Number(button.dataset.accent) === settings.accent);
	const hint = find("#color-hint");
	hint.textContent = hints[settings.colorMode];
	hint.hidden = !hint.textContent;
}

function check(button: HTMLButtonElement, on: boolean) {
	button.setAttribute("aria-checked", String(on));
}

const place = (element: HTMLElement, degrees: number, radius: number) =>
	(element.style.transform = `rotate(${degrees}deg) translateY(${-radius}px)`);

// Follows what changes by itself. Call this with every frame while the section is open.
let shown = "";
export function tickColor() {
	const time = serverTime();
	const hour = localHour(time, utcOffset);
	const minutes = Math.floor(hour * 60);
	const key = [hue, settings.accent, settings.colorMode, minutes, wheel.clientWidth].join();
	if (key === shown) return;
	shown = key;
	if (settings.colorMode === "daylight") {
		const clock = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
		find("#daylight-now").textContent = `${names.find(([until]) => hour < until)![1]} at ${clock}`;
		dayMarker.style.left = `${(hour / 24) * 100}%`;
		return;
	}
	const radius = wheel.clientWidth / 2 - 22; // the middle of the ring
	place(thumb, hue, radius);
	// The accent is on the wheel too, on the side that suits the hue.
	accentDot.hidden = settings.accent === 0;
	place(accentDot, accentHue(hue, settings.accent), radius);
	wheel.setAttribute("aria-valuenow", String(Math.round(hue)));
}

function chooseHue(value: number) {
	const changes: Partial<Settings> = { hue: ((Math.round(value) % 360) + 360) % 360 };
	// Drift starts again from here. The server sets this too, but until it answers the wheel would jump.
	if (settings.colorMode === "drift") changes.colorSince = serverTime();
	changeSettings(changes);
}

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
	button.addEventListener("click", () => {
		const colorMode = button.dataset.mode as ColorMode;
		if (colorMode === settings.colorMode) return;
		const changes: Partial<Settings> = { colorMode, colorSince: serverTime() };
		// From drift to your own keeps the colour that just came by.
		if (settings.colorMode === "drift" && colorMode === "custom") changes.hue = Math.round(hue) % 360;
		changeSettings(changes);
	});
}
for (const button of accentButtons) {
	button.addEventListener("click", () => changeSettings({ accent: Number(button.dataset.accent) }));
}

onTint(() => {
	for (const button of accentButtons) {
		button.style.setProperty("--second", accentAt(hue, Number(button.dataset.accent)));
	}
});
onChange((change) => {
	if (change === "settings") showSettings();
});
