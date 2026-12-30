// The config tab: the brightness, and the size and drawings of the current pattern. The colour is in color.ts.
import { catalog } from "../catalog";
import { changeSettings, choosePattern, onChange, pattern, settings } from "../canvas";
import { find, setSlider } from "./dom";
import { showDrawings } from "./drawings";
import { isAsleep, wakeUp } from "./sleep";

const brightness = find<HTMLInputElement>("#brightness");
const size = find<HTMLInputElement>("#size");

// Every pattern has its own setting for the size, but they all share one slider.
const sizes = {
	pixelSize: { min: 20, max: 60, step: 5 },
	mazeSize: { min: 20, max: 60, step: 2 },
	gridSize: { min: 80, max: 270, step: 10 },
	tileSize: { min: 80, max: 400, step: 10 },
	foldSize: { min: 58, max: 72, step: 2 },
	moonSize: { min: 55, max: 110, step: 5 },
	blockSize: { min: 30, max: 110, step: 5 },
};
type SizeName = keyof typeof sizes;
let sizeName: SizeName | undefined; // of the current pattern, if it has one
let resizing = false; // while the slider is dragged, so changes from other devices don't move it back

// Call this when the tab opens too, as the drawings only load once they're in view.
export function showConfig() {
	const available = catalog.find((entry) => entry.pattern.name === pattern)?.options ?? [];
	find("#drawing-tools").hidden = !available.includes("drawing");
	sizeName = (Object.keys(sizes) as SizeName[]).find((name) => available.includes(name));
	resizing = false;
	find("#size-label").hidden = !sizeName;
	showSize();
	if (available.includes("drawing")) showDrawings();
}

// The brightness has no use in the dark, so then there's a button to wake up instead.
export function tickConfig() {
	const asleep = isAsleep();
	find("#brightness-label").hidden = asleep;
	find("#wake").hidden = !asleep;
}

function showSize() {
	if (!sizeName || resizing) return;
	const { min, max, step } = sizes[sizeName];
	Object.assign(size, { min, max, step });
	setSlider(size, settings[sizeName]);
}

function showSettings() {
	setSlider(brightness, settings.brightness);
	showSize();
}

find("#wake").addEventListener("click", wakeUp);
find("#restart").addEventListener("click", () => choosePattern(pattern));
brightness.addEventListener("input", () => changeSettings({ brightness: brightness.valueAsNumber }));
size.addEventListener("input", () => {
	resizing = true;
	setSlider(size, size.valueAsNumber);
	if (sizeName && sizeName !== "pixelSize") changeSettings({ [sizeName]: size.valueAsNumber });
});
for (const event of ["change", "pointerup", "pointercancel"]) size.addEventListener(event, () => (resizing = false));
// Wavefunction has to start again for another size, so only when the slider is released.
size.addEventListener("change", () => {
	if (sizeName !== "pixelSize") return;
	changeSettings({ pixelSize: size.valueAsNumber });
	choosePattern("wavefunction");
});

onChange((change) => {
	if (change === "settings") showSettings();
	if (change === "pattern") showConfig();
});
