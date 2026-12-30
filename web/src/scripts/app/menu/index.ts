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
	playPrevious,
	settings,
	stepPattern,
} from "../canvas";
import { isEditorOpen } from "../editor";
import { applyScreen, isOn, setOn } from "../../screen";
import { tickColor } from "./color";
import { showConfig, tickConfig } from "./config";
import { tickDevice } from "./device";
import { find, findAll } from "./dom";
import { scrollToCurrent, showPatterns } from "./patterns";
import { finishArranging, isArranging, setArranging } from "./screens";
import { tickSleep } from "./sleep";
import { updateTint } from "./tint";

const closeAfter = 45_000; // without use (ms)
const closeArrangingAfter = 180_000; // longer, to walk around the room and look at the numbers

const ui = find("#ui"); // the menu and everything that opens with it
const menu = find("#menu");
const sections = find("#sections");
const tabs = findAll<HTMLButtonElement>("#tabs button");
const number = find("#number");
const picker = find<HTMLSelectElement>("#pattern");

const isOpen = () => !ui.hidden && !ui.classList.contains("away");
let section = "config";

function openMenu() {
	ui.hidden = false;
	updateTint();
	showSection(section);
	tickColor();
	showPlayback();
	menu.getBoundingClientRect(); // so it slides in from its old place
	ui.classList.remove("away");
	menu.focus({ preventScroll: true });
	keepOpen();
	requestAnimationFrame(tick);
}

function closeMenu() {
	setArranging(false);
	ui.classList.add("away");
	clearTimeout(closeTimer);
	window.setTimeout(() => {
		if (!isOpen()) ui.hidden = true;
	}, 260); // after it has slid out
	(document.activeElement as HTMLElement | null)?.blur();
}

// Closes by itself after a while. Not while the editor is open or a finger is down.
let closeTimer: number | undefined;
let pressed = false;
function keepOpen() {
	clearTimeout(closeTimer);
	if (!isOpen()) return;
	closeTimer = window.setTimeout(
		() => {
			if (pressed || isEditorOpen()) return keepOpen();
			closeMenu();
			section = "config"; // whoever comes by next starts at the beginning
		},
		isArranging() ? closeArrangingAfter : closeAfter,
	);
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
	if (time - lastSecond < 500) return;
	lastSecond = time;
	showPlayback();
	tickColor();
	tickSleep();
	if (section === "settings") tickDevice();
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
	find("#pattern-picker").hidden = id !== "config";
	if (changed) sections.scrollTop = 0;
	if (id === "config") showConfig();
	if (id === "patterns") {
		showPatterns();
		scrollToCurrent();
	}
	if (id === "settings") tickDevice();
	tickSleep();
}

// Only touches what's different, as this runs often.
function setText(element: HTMLElement, text: string) {
	if (element.textContent !== text) element.textContent = text;
}

function showPlayback() {
	find("#shuffle").setAttribute("aria-pressed", String(settings.shuffle));
	if (picker.value !== pattern) picker.value = pattern;
	tickConfig();
}

// Always in the order of the menu, also during shuffle.
function playNext() {
	const names = catalog.map((entry) => entry.pattern.name as string);
	choosePattern(names[(names.indexOf(pattern) + 1) % names.length]);
}

find("#next").addEventListener("click", playNext);
find("#previous-pattern").addEventListener("click", playPrevious);
find("#shuffle").addEventListener("click", () => changeSettings({ shuffle: !settings.shuffle }));
find("#menu-close").addEventListener("click", closeMenu);

for (const entry of catalog) picker.add(new Option(entry.label, entry.pattern.name));
picker.addEventListener("change", () => {
	choosePattern(picker.value);
	menu.focus({ preventScroll: true }); // or the keys below would look for a pattern in the list
});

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
ui.addEventListener("click", (event) => {
	if (event.detail && event.target !== picker)
		(isArranging() ? find("#arrange") : menu).focus({ preventScroll: true });
});

document.addEventListener("keydown", (event) => {
	if (event.defaultPrevented || isEditorOpen() || event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.key === "Escape" && isOpen()) isArranging() ? finishArranging() : closeMenu();
	if (event.repeat || event.target === picker) return;
	const key = event.key.toLowerCase(); // also with caps lock
	if (key === "m") isOpen() ? closeMenu() : openMenu();
	if (key === "n") playNext();
	if (key === "p") playPrevious();
	if (key === "f") {
		setOn("fullscreen", !isOn("fullscreen"));
		applyScreen();
	}
	// Through the looks of the current pattern, if it has several. Sliders and the like need these keys themselves.
	const step = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key];
	if (step && !(event.target as HTMLElement).closest("button, input, select, a")) stepPattern(step);
	// Starts the current pattern again on every screen, unless the key is meant for a control.
	if (event.code === "Space" && !(event.target as HTMLElement).closest("button, input, select, a")) {
		event.preventDefault();
		choosePattern(pattern);
	}
});

// Swipes count as soon as the finger is far enough, without waiting for it to let go. Start is called when a finger
// touches the element, and returns what to do with the swipe, if anything.
const swipeDistance = 80; // px
type Direction = "left" | "right" | "up" | "down";
function onSwipe(element: HTMLElement, start: (target: HTMLElement) => ((direction: Direction) => void) | undefined) {
	let swipe: { x: number; y: number; done: (direction: Direction) => void } | null = null;
	element.addEventListener(
		"touchstart",
		(event) => {
			const done = event.touches.length === 1 ? start(event.target as HTMLElement) : undefined;
			swipe = done ? { x: event.touches[0].clientX, y: event.touches[0].clientY, done } : null;
		},
		{ passive: true },
	);
	element.addEventListener(
		"touchmove",
		(event) => {
			if (!swipe) return;
			const x = event.touches[0].clientX - swipe.x;
			const y = event.touches[0].clientY - swipe.y;
			const [long, short] = [Math.abs(x), Math.abs(y)].sort((a, b) => b - a);
			if (long < swipeDistance || long < short * 1.5) return; // too short, or too diagonal
			const { done } = swipe;
			swipe = null; // only once per touch
			done(Math.abs(x) > Math.abs(y) ? (x < 0 ? "left" : "right") : y < 0 ? "up" : "down");
		},
		{ passive: true },
	);
}

// A swipe in any direction closes the menu, as phones have little space next to it to tap. Where the content can still
// scroll that way, it scrolls instead. Sliders are left alone.
onSwipe(menu, (target) => {
	if (target.closest("input")) return;
	const { scrollTop, clientHeight, scrollHeight } = sections;
	const scrolls = sections.contains(target);
	const canClose = {
		up: !scrolls || scrollTop + clientHeight >= scrollHeight - 1,
		down: !scrolls || scrollTop <= 0,
		left: true,
		right: true,
	};
	return (direction) => canClose[direction] && closeMenu();
});

// Left or right on the picture changes the pattern, like turning a page.
onSwipe(find("#canvas"), () => {
	if (isOpen()) return;
	return (direction) => {
		if (direction === "left") playNext();
		if (direction === "right") playPrevious();
	};
});

// While the screens are being rearranged anywhere, every screen shows which one it is.
function showNumber() {
	const index = layout.screens.findIndex(({ id }) => id === ownId());
	number.hidden = !identifying || index === -1;
	setText(number, String(index + 1));
}

onChange((change) => {
	if (change === "layout" || change === "identify") showNumber();
	if (change === "connection") find("#offline").hidden = isConnected();
	if ((change === "settings" || change === "pattern") && isOpen()) showPlayback();
});
