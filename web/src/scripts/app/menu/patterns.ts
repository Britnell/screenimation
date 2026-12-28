// The gallery of patterns, and what shuffle does.
import { catalog } from "../catalog";
import { changeSettings, choosePattern, onChange, pattern, settings } from "../canvas";
import { find } from "./dom";

const shuffleTimes = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 120]; // minutes

const sections = find("#sections");
const container = find("#section-patterns");

const tiles = new Map<string, HTMLButtonElement>();
for (const { pattern: item, label } of catalog) {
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
		choosePattern(item.name);
	});
	find("#tiles").append(tile);
	tiles.set(item.name, tile);
}

export function showPatterns() {
	for (const [name, tile] of tiles) tile.setAttribute("aria-current", String(name === pattern));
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

onChange((change) => {
	if (change === "settings") showSettings();
	if (change === "pattern") showPatterns();
});
