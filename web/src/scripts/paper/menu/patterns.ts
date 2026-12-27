// The gallery of patterns, the options of the one that's showing, and what shuffle does.
import { catalog } from "../catalog";
import { changeSettings, choosePattern, onChange, pattern, settings } from "../canvas";
import { find, setSlider } from "./dom";
import { showDrawings } from "./drawings";

const shuffleTimes = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120]; // minutes

const sections = find("#sections");
const container = find("#section-patterns");
const options = find("#pattern-options");
const pixelSize = find<HTMLInputElement>("#pixel-size");
const gridSize = find<HTMLInputElement>("#grid-size");

let resizing = false; // while the pixel size is dragged, so changes from other devices don't move it back
let tapped = ""; // the tile that was just tapped here, until its options are shown
const tiles = new Map<string, HTMLButtonElement>();
for (const { pattern: item, label, kind } of catalog) {
	const tile = document.createElement("button");
	tile.className = "tile";
	const picture = document.createElement("span");
	picture.className = "picture";
	// If there's no preview, the gradient is what's left.
	picture.style.backgroundImage = `url(/previews/${item.name}.webp), linear-gradient(160deg, #fff, #bbb)`;
	const name = document.createElement("span");
	name.className = "name";
	name.textContent = label;
	tile.append(picture, name);
	tile.addEventListener("click", () => {
		if (isPicking()) return toggleSkip(item.name);
		tapped = item.name;
		choosePattern(item.name);
	});
	find(`#tiles-${kind}`).append(tile);
	tiles.set(item.name, tile);
}

// Marks the current one and puts its options below it.
export function showPatterns() {
	if (container.hidden) return;
	const tile = tiles.get(pattern);
	const top = tile?.getBoundingClientRect().top ?? 0;
	for (const [name, item] of tiles) item.setAttribute("aria-current", String(name === pattern));

	const available = catalog.find((entry) => entry.pattern.name === pattern)?.options ?? [];
	options.hidden = !available.length || isPicking();
	if (tile && tile.nextElementSibling !== options) tile.after(options);
	find("#drawing-tools").hidden = !available.includes("drawing");
	find("#pixel-size-label").hidden = !available.includes("pixelSize");
	find("#grid-size-label").hidden = !available.includes("gridSize");
	if (available.includes("drawing")) showDrawings();

	// The options moved, but what was tapped stays under the finger.
	if (tile) sections.scrollTop += tile.getBoundingClientRect().top - top;
	if (tapped === pattern && !options.hidden) showOptions();
	if (tapped === pattern) tapped = "";
}

// Scrolls down if the options are out of sight, but keeps the tile in sight too.
function showOptions() {
	const { top, bottom } = sections.getBoundingClientRect();
	const hiddenPart = options.getBoundingClientRect().bottom + 12 - bottom;
	const room = tiles.get(pattern)!.getBoundingClientRect().top - 12 - top;
	const distance = Math.min(hiddenPart, room);
	if (distance > 0) sections.scrollBy({ top: distance, behavior: "smooth" });
}

// Puts the current one in the middle, when the gallery comes into view.
export function scrollToCurrent() {
	const tile = tiles.get(pattern)?.getBoundingClientRect();
	const { top, height } = sections.getBoundingClientRect();
	if (tile && !(tile.top >= top && tile.bottom <= top + height)) {
		sections.scrollTop += tile.top - top - (height - tile.height) / 2;
	}
}

function showSettings() {
	if (!resizing) setSlider(pixelSize, settings.pixelSize);
	setSlider(gridSize, settings.gridSize);
	const count = catalog.filter((entry) => !settings.shuffleSkip.includes(entry.pattern.name)).length;
	find("#shuffle-pick").textContent =
		count === catalog.length ? "All patterns" : `${count} of ${catalog.length} patterns`;
	find("#shuffle-minutes").textContent = `${settings.shuffleMinutes} min`;
	if (!settings.shuffle && isPicking()) setPicking(false);
	find("#shuffle-options").hidden = !settings.shuffle || isPicking();
	for (const [name, tile] of tiles) {
		const skipped = settings.shuffleSkip.includes(name);
		tile.classList.toggle("skipped", skipped);
		if (isPicking()) tile.setAttribute("aria-pressed", String(!skipped));
		else tile.removeAttribute("aria-pressed");
	}
}

// Choosing which patterns take part in shuffle: a tap on a tile then switches it on or off.
const isPicking = () => container.classList.contains("picking");

function setPicking(on: boolean) {
	container.classList.toggle("picking", on);
	find("#pick-bar").hidden = !on;
	showSettings();
	showPatterns();
}

function toggleSkip(name: string) {
	const { shuffleSkip } = settings;
	const others = shuffleSkip.filter((item) => item !== name);
	changeSettings({ shuffleSkip: others.length < shuffleSkip.length ? others : [...others, name] });
}

function changeShuffleTime(step: 1 | -1) {
	const times = step > 0 ? shuffleTimes : [...shuffleTimes].reverse();
	const next = times.find((time) => (time - settings.shuffleMinutes) * step > 0);
	if (next) changeSettings({ shuffleMinutes: next });
}

find("#shuffle-pick").addEventListener("click", () => setPicking(true));
find("#pick-done").addEventListener("click", () => setPicking(false));
find("#pick-all").addEventListener("click", () => changeSettings({ shuffleSkip: [] }));
find("#shuffle-shorter").addEventListener("click", () => changeShuffleTime(-1));
find("#shuffle-longer").addEventListener("click", () => changeShuffleTime(1));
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
	if (change === "pattern") showPatterns();
});
