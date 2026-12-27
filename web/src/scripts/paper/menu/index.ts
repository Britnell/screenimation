// The menu: opens with a tap on the canvas, on any screen, and changes things for all of them.
// This file has the parts that are always there. Each section has its own file.
import { catalog } from "../catalog";
import {
	changeSettings,
	choosePattern,
	identifying,
	isConnected,
	layout,
	onChange,
	ownId,
	pattern,
	serverTime,
	settings,
	showNumbers,
} from "../canvas";
import { isEditorOpen } from "../editor";
import { applyScreen, isOn, setOn } from "../../screen";
import { tickColor } from "./color";
import { tickDevice } from "./device";
import { find, findAll, setSlider } from "./dom";
import { scrollToCurrent, showPatterns } from "./patterns";
import { drawLayout } from "./screens";
import { isAsleep, tickSleep, wakeUp } from "./sleep";
import { updateTint } from "./tint";

const closeAfter = 45_000; // without use (ms)

const menu = find("#menu");
const sections = find("#sections");
const tabs = findAll<HTMLButtonElement>("#tabs button");
const brightness = find<HTMLInputElement>("#brightness");
const wake = find("#wake");
const number = find("#number");

const isOpen = () => !menu.hidden && !menu.classList.contains("away");
let section = "patterns";

function openMenu() {
	menu.hidden = false;
	updateTint();
	showSection(section);
	showPlaying();
	menu.getBoundingClientRect(); // so it slides in from its old place
	menu.classList.remove("away");
	document.body.classList.add("menu-open");
	menu.focus({ preventScroll: true });
	keepOpen();
	requestAnimationFrame(tick);
}

function closeMenu() {
	menu.classList.add("away");
	document.body.classList.remove("menu-open");
	clearTimeout(closeTimer);
	showNumbers(false);
	setTall(false);
	window.setTimeout(() => {
		if (!isOpen()) menu.hidden = true;
	}, 260); // after it has slid out
	(document.activeElement as HTMLElement | null)?.blur();
}

// Closes by itself after a while. Not while the editor is open or a finger is down.
let closeTimer: number | undefined;
let pressed = false;
function keepOpen() {
	clearTimeout(closeTimer);
	if (!isOpen()) return;
	closeTimer = window.setTimeout(() => {
		if (pressed || isEditorOpen()) return keepOpen();
		closeMenu();
		section = "patterns"; // whoever comes by next starts at the beginning
	}, closeAfter);
}
for (const event of ["pointerdown", "pointermove", "keydown", "input", "wheel"]) {
	document.addEventListener(event, keepOpen, { passive: true });
}
sections.addEventListener("scroll", keepOpen, { passive: true });
document.addEventListener("pointerdown", () => (pressed = true));
for (const event of ["pointerup", "pointercancel"]) document.addEventListener(event, () => (pressed = false));

// What changes by itself, only while the menu is open.
let lastSecond = 0;
function tick(time: number) {
	if (!isOpen()) return;
	requestAnimationFrame(tick);
	updateTint();
	if (section === "color") tickColor();
	if (time - lastSecond < 500) return;
	lastSecond = time;
	showPlaying();
	tickSleep();
	if (section === "device") tickDevice();
}

function showSection(id: string) {
	const changed = section !== id;
	section = id;
	for (const tab of tabs) {
		const selected = tab.dataset.section === id;
		tab.setAttribute("aria-selected", String(selected));
		tab.tabIndex = selected ? 0 : -1;
		find(`#section-${tab.dataset.section}`).hidden = !selected;
	}
	if (changed) sections.scrollTop = 0;
	showNumbers(id === "screens");
	if (id === "patterns") {
		showPatterns();
		scrollToCurrent();
	}
	if (id === "color") tickColor();
	if (id === "screens") drawLayout();
	if (id === "device") tickDevice();
	tickSleep();
}

// Only touches what's different, as this runs often.
function setText(element: HTMLElement, text: string) {
	if (element.textContent !== text) element.textContent = text;
}

function showPlaying() {
	const entry = catalog.find((item) => item.pattern.name === pattern);
	const asleep = isAsleep();
	const kind = entry?.kind === "across" ? "Across all screens" : "On every screen";
	const minutes = settings.shuffleMinutes;
	const shuffleNote = `Changes every ${minutes === 1 ? "minute" : `${minutes} min`}`;
	setText(find("#playing-name"), asleep ? "Asleep" : (entry?.label ?? ""));
	setText(find("#playing-note"), asleep ? "All screens are dark" : settings.shuffle ? shuffleNote : kind);
	find("#shuffle").setAttribute("aria-pressed", String(settings.shuffle));
	brightness.hidden = asleep;
	wake.hidden = !asleep;
	setSlider(brightness, settings.brightness);
}

function playNext() {
	const names = catalog.map((entry) => entry.pattern.name as string);
	const allowed = names.filter(
		(name) => name === pattern || !settings.shuffle || !settings.shuffleSkip.includes(name),
	);
	choosePattern(allowed[(allowed.indexOf(pattern) + 1) % allowed.length]);
}

find("#next").addEventListener("click", playNext);
find("#restart").addEventListener("click", () => choosePattern(pattern));
find("#shuffle").addEventListener("click", () => changeSettings({ shuffle: !settings.shuffle }));
find("#menu-close").addEventListener("click", closeMenu);
wake.addEventListener("click", wakeUp);
brightness.addEventListener("input", () => changeSettings({ brightness: brightness.valueAsNumber }));

tabs.forEach((tab, i) => {
	tab.addEventListener("click", () => showSection(tab.dataset.section!));
	tab.addEventListener("keydown", (event) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = tabs[(i + step + tabs.length) % tabs.length];
		showSection(next.dataset.section!);
		next.focus();
	});
});

find("#canvas").addEventListener("click", () => (isOpen() ? closeMenu() : openMenu()));

// A mouse or finger leaves the focus on what it touched, and then the spacebar would press that again.
menu.addEventListener("click", (event) => {
	if (event.detail) menu.focus({ preventScroll: true });
});

document.addEventListener("keydown", (event) => {
	if (event.defaultPrevented || isEditorOpen() || event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.key === "Escape" && isOpen()) closeMenu();
	if (event.repeat) return;
	const key = event.key.toLowerCase(); // also with caps lock
	if (key === "m") isOpen() ? closeMenu() : openMenu();
	if (key === "n") playNext();
	if (key === "f") {
		setOn("fullscreen", !isOn("fullscreen"));
		applyScreen();
	}
	// Starts the current pattern again on every screen, unless the key is meant for a control.
	if (event.code === "Space" && !(event.target as HTMLElement).closest("button, input, select, a, [role=slider]")) {
		event.preventDefault();
		choosePattern(pattern);
	}
});

// The sheet on phones: drag it up to make it taller, or down to close it. A tap switches the height.
const handle = find("#menu-handle");
let pull: { pointer: number; start: number; distance: number } | null = null;
let wasPulled = false; // a drag ends with a click too

function setTall(tall: boolean) {
	menu.classList.toggle("tall", tall);
	handle.setAttribute("aria-expanded", String(tall));
	if (!menu.hidden && section === "screens") drawLayout();
}

handle.addEventListener("pointerdown", (event) => {
	if (pull) return;
	handle.setPointerCapture(event.pointerId);
	pull = { pointer: event.pointerId, start: event.clientY, distance: 0 };
	menu.style.transition = "none";
});
handle.addEventListener("pointermove", (event) => {
	if (event.pointerId !== pull?.pointer) return;
	pull.distance = event.clientY - pull.start;
	menu.style.transform = `translateY(${Math.max(pull.distance, 0)}px)`;
});
handle.addEventListener("lostpointercapture", (event) => {
	if (event.pointerId !== pull?.pointer) return;
	const { distance } = pull;
	pull = null;
	wasPulled = Math.abs(distance) > 10;
	menu.style.transition = "";
	menu.style.transform = "";
	if (distance < -30) setTall(true);
	if (distance > 60) menu.classList.contains("tall") && distance < 250 ? setTall(false) : closeMenu();
});
handle.addEventListener("click", () => {
	if (!wasPulled) setTall(!menu.classList.contains("tall"));
	wasPulled = false;
});

// While the screens section is open anywhere, every screen shows which one it is.
function showNumber() {
	const index = layout.screens.findIndex(({ id }) => id === ownId());
	number.hidden = !identifying || index === -1;
	setText(number, String(index + 1));
}

onChange((change) => {
	if (change === "layout" || change === "identify") showNumber();
	if (change === "connection") find("#offline").hidden = isConnected();
	if ((change === "settings" || change === "pattern") && isOpen()) showPlaying();
});
