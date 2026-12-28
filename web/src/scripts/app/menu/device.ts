// Full screen and stay awake, only for this device. The buttons just save the choice. The click then reaches the
// document, where screen.ts applies it.
import { canFullscreen, isActive, isOn, onScreenChange, setOn } from "../../screen";
import { find } from "./dom";

const fullscreen = find<HTMLButtonElement>("#fullscreen");
const awake = find<HTMLButtonElement>("#awake");

// Also when it's on, but the browser has dropped it, for example after reloading the page.
function show(button: HTMLButtonElement, setting: "fullscreen" | "awake", description: string) {
	const on = isOn(setting);
	const text = on && !isActive(setting) ? "On, but paused by the browser. Tap anywhere to resume" : description;
	button.setAttribute("aria-checked", String(on));
	const note = find(`#${setting}-note`);
	if (note.textContent !== text) note.textContent = text;
}

export function tickDevice() {
	if (canFullscreen) show(fullscreen, "fullscreen", "Hides the bars of the browser");
	show(awake, "awake", "The screen never turns off by itself");
}

if (!canFullscreen) {
	fullscreen.disabled = true;
	find("#fullscreen-note").textContent =
		"This browser can't do it from here. Use Add to Home Screen in its share menu, and open it from there";
}
fullscreen.addEventListener("click", () => setOn("fullscreen", !isOn("fullscreen")));
awake.addEventListener("click", () => setOn("awake", !isOn("awake")));
onScreenChange(tickDevice);
