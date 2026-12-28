// The pop-up with the colour (color.ts), the brightness and the options of the current pattern.
import { catalog } from "../catalog";
import { changeSettings, choosePattern, onChange, pattern, settings } from "../canvas";
import { find, setSlider } from "./dom";
import { showDrawings } from "./drawings";
import { isAsleep, wakeUp } from "./sleep";

const brightness = find<HTMLInputElement>("#brightness");
const pixelSize = find<HTMLInputElement>("#pixel-size");
const gridSize = find<HTMLInputElement>("#grid-size");

let resizing = false; // while the pixel size is dragged, so changes from other devices don't move it back

// Call this when the pop-up opens too, as the drawings only load once they're in view.
export function showOptions() {
	const available = catalog.find((entry) => entry.pattern.name === pattern)?.options ?? [];
	find("#drawing-tools").hidden = !available.includes("drawing");
	find("#pixel-size-label").hidden = !available.includes("pixelSize");
	find("#grid-size-label").hidden = !available.includes("gridSize");
	if (available.includes("drawing")) showDrawings();
}

// The brightness has no use in the dark, so then there's a button to wake up instead.
export function tickOptions() {
	const asleep = isAsleep();
	find("#brightness-label").hidden = asleep;
	find("#wake").hidden = !asleep;
}

function showSettings() {
	setSlider(brightness, settings.brightness);
	setSlider(gridSize, settings.gridSize);
	if (!resizing) setSlider(pixelSize, settings.pixelSize);
}

find("#wake").addEventListener("click", wakeUp);
brightness.addEventListener("input", () => changeSettings({ brightness: brightness.valueAsNumber }));
gridSize.addEventListener("input", () => changeSettings({ gridSize: gridSize.valueAsNumber }));
pixelSize.addEventListener("input", () => {
	resizing = true;
	setSlider(pixelSize, pixelSize.valueAsNumber);
});
for (const event of ["change", "pointerup", "pointercancel"])
	pixelSize.addEventListener(event, () => (resizing = false));
// Only when it's released, because wave has to start again.
pixelSize.addEventListener("change", () => {
	changeSettings({ pixelSize: pixelSize.valueAsNumber });
	choosePattern("wave");
});

onChange((change) => {
	if (change === "settings") showSettings();
	if (change === "pattern") showOptions();
});
