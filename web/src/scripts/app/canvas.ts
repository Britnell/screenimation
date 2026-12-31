// The shared canvas: connects to the server, tracks the master, clock, layout and settings, and plays the
// patterns. Each pattern is a file in ./patterns that only chooses and draws its own scene.
// The menu is separate, in menu.ts. It uses the state and functions exported here.
import paper from "paper";
import { io } from "socket.io-client";
import { setTone } from "../color";
import { currentColor, sleepBrightness } from "./colorModes";
import type { Drawing } from "./drawing";
import { createGrid } from "./grid";
import { defaultSettings, type Settings } from "./settings";
import { measureSpeed } from "./speed";
import { loadDrawing } from "./storage";

// Top left corner and size, in pixels of the shared canvas. Those are CSS pixels on a screen with a scale of 1.
export type Box = { x: number; y: number; width: number; height: number };
export type Layout = {
	// Without a group, a screen is on its own. The scale is how much larger it draws everything, to make up for its
	// pixel density. The size already includes it.
	screens: (Box & { id: string; group?: string; scale: number })[];
	bounds: Box;
	groups: string[]; // the names of all of them, also those without screens
};
// Screens that show one picture together, or a single screen on its own. Here 0, 0 is the middle of the group.
export type Group = { screens: (Box & { id: string })[]; bounds: Box };

// The random choices of a pattern, shared with every screen. Each pattern adds its own.
// The cut goes up when someone steps through a pattern, and then screens fade to the new scene.
type Scene = { pattern: string; cut?: number };
export type Pattern<S extends Scene> = {
	name: S["pattern"]; // also how the server and the menu refer to it
	// Everything it draws, except the background. Only visible while the pattern is showing.
	items: paper.Item;
	// Every group of screens shows the same picture around its own middle, which is 0, 0. Larger groups show more of it.
	// These patterns use groups instead of layout. The others don't know about groups yet, and draw in shared canvas
	// coordinates.
	grouped?: true;
	// Master only, every frame: the next scene, or null to keep the current one.
	next(current: S | null, now: number): S | null;
	// Master only, when someone presses an arrow key: the scene to fade to, for patterns with several looks.
	step?(current: S, now: number, direction: 1 | -1): S;
	// Draws in the coordinates above. The view is the part this screen looks at.
	draw(scene: S, now: number, view: Box): void;
};

// Chrome only has this since version 92, and some patterns use it.
if (!Array.prototype.at) {
	Object.defineProperty(Array.prototype, "at", {
		value(this: unknown[], index: number) {
			return this[index < 0 ? this.length + index : index];
		},
	});
}

const stage = document.querySelector<HTMLElement>("#stage")!; // both canvases, to dim them together
const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
paper.setup(canvas);

export const background = new paper.Path({ closed: true });
const grid = createGrid();

const socket = io(`http://${location.hostname}:3000/app`);

// Everything below is shared by all screens. Only change it with the functions further down.
export let settings: Settings = { ...defaultSettings };
export let pattern = ""; // the name of the one that's showing
// For wavefunction. Until someone chooses or edits one, every screen loads the default one by itself.
// Null until then.
export let drawing: Drawing | null = null;
export let layout: Layout = {
	screens: [],
	bounds: { x: 0, y: 0, width: 0, height: 0 },
	groups: [],
};
export let groups: Group[] = []; // follows from the layout. Every screen is in exactly one
export let master: string | undefined; // the id of a screen in the layout
export const ownId = () => socket.id; // the same for this screen. It changes with every connection
export const isConnected = () => socket.connected;
export let identifying = false; // whether every screen shows its number, because they're being rearranged
let calibrating = false; // whether every screen shows a grid instead, because their scales are being adjusted
export let utcOffset = 0; // of the server, in minutes

// The same settings, for the patterns. The hue is the one of this moment, so it can also come from the time of day.
export let hue = 0;
export let mazeSize = settings.mazeSize;
export let gridSize = settings.gridSize;
export let pixelSize = settings.pixelSize;
export let tileSize = settings.tileSize;
export let foldSize = settings.foldSize;
export let moonSize = settings.moonSize;
export let blockSize = settings.blockSize;

// What the menu can listen for. Changes with every frame, such as the hue in daylight, aren't included.
export type Change = "settings" | "pattern" | "drawing" | "layout" | "identify" | "connection";
const listeners: ((change: Change) => void)[] = [];
export const onChange = (listener: (change: Change) => void) => listeners.push(listener);
const notify = (change: Change) => listeners.forEach((listener) => listener(change));

let run = 0; // from the server, different every time a pattern starts
let scene: Scene | null = null; // what the current pattern last chose. Null until the master has started it
let isMaster = false;
let patterns: Pattern<any>[] = [];

// Clocks differ between devices, so everyone uses the server's. Only works once connected.
let clockOffset: number | null = null;
export const serverTime = () => performance.now() + clockOffset!;

const syncInterval = 60_000; // clocks drift apart by a second or more per day (ms)

async function syncClock() {
	let fastest = Infinity;
	let offset = 0;
	for (let i = 0; i < 8; i++) {
		const sent = performance.now();
		const time: number = await socket.emitWithAck("time");
		const roundTrip = performance.now() - sent;
		// The fastest reply is the most accurate. Assume half of it was the way back.
		if (roundTrip < fastest) {
			fastest = roundTrip;
			offset = time + roundTrip / 2 - performance.now();
		}
	}
	if (clockOffset !== null) {
		const change = Math.abs(offset - clockOffset);
		if (change <= fastest / 2) return; // it can't be measured more precisely, so don't make the picture jump
		// This device or the server was asleep. Catching up would take long, so the master starts with a new scene.
		if (change > 60_000 && isMaster) scene = null;
	}
	clockOffset = offset;
}
window.setInterval(() => {
	if (socket.connected && !document.hidden) syncClock().catch(console.warn);
}, syncInterval);

// Lets the server put this screen back in its place after a reload.
const tab = sessionStorage.getItem("tab") ?? Math.random().toString(36).slice(2);
sessionStorage.setItem("tab", tab);

// Belongs to the device, so unlike its position it's also kept for new tabs.
const savedScale = () => Number(localStorage.getItem("scale")) || 1;

let speed = 0; // of this device. Measured once per page load, and sent again with every connection

function register() {
	// Hidden pages stop animating, so they can't be the master.
	if (!socket.connected || clockOffset === null || document.hidden) return;
	socket.emit("register", {
		width: window.innerWidth,
		height: window.innerHeight,
		tab,
		scale: savedScale(),
		speed,
		patterns: patterns.map(({ name }) => name), // for shuffle
	});
	// The server forgets this when a screen leaves.
	if (wantsNumbers) socket.emit("identify", true);
	if (wantsGrid) socket.emit("calibrate", true);
}

measureSpeed()
	.then((value) => {
		speed = value;
		register();
	})
	.catch(console.warn); // it can still be the master if there's no other

async function join() {
	await syncClock();
	register();
}

socket.on("connect", () => {
	notify("connection");
	join().catch(console.warn);
});
socket.on("disconnect", () => {
	isMaster = false;
	unconfirmed = {}; // the reply may never come
	setIdentifying(false);
	calibrating = false;
	notify("connection");
});
window.addEventListener("resize", register);
document.addEventListener("visibilitychange", () => {
	if (!socket.connected) return;
	if (document.hidden) socket.emit("leave");
	else join().catch(console.warn);
});

// Sent whenever a screen joins, leaves or changes size, as that can change the master.
type State = {
	master?: string;
	pattern: string;
	run: number;
	scene: Scene | null;
	settings: Settings;
	drawing: Drawing | null; // null until someone chooses or edits one
	utcOffset: number;
};
socket.on("state", (state: State) => {
	master = state.master;
	isMaster = master === socket.id;
	utcOffset = state.utcOffset;
	if (state.drawing) setDrawing(state.drawing);
	received = state.settings;
	setSettings(received);
	setPattern(state.pattern, state.run);
	scene = state.scene;
});
socket.on("pattern", setPattern);
socket.on("scene", (value: Scene, sceneRun: number) => {
	if (sceneRun === run) scene = value;
});
// Only the master gets this.
socket.on("step", (direction: 1 | -1) => {
	if (!isMaster || !scene || clockOffset === null) return;
	const next = patterns.find(({ name }) => name === pattern)?.step?.(scene, serverTime(), direction);
	if (!next) return;
	scene = { ...next, cut: (scene.cut ?? 0) + 1 };
	socket.emit("scene", scene, run);
});
socket.on("settings", (value: Settings) => {
	received = value;
	setSettings(value);
});
socket.on("drawing", setDrawing);
socket.on("identify", setIdentifying);
socket.on("calibrate", (value: boolean) => (calibrating = value));
// Sent right after "state", so the master is already up to date.
socket.on("layout", (value: Layout) => {
	layout = value;
	groups = findGroups(value);
	const own = value.screens.find(({ id }) => id === socket.id);
	if (own && own.scale !== savedScale()) localStorage.setItem("scale", String(own.scale));
	notify("layout");
});

function findGroups({ screens }: Layout): Group[] {
	const members = new Map<string, Layout["screens"]>();
	for (const screen of screens) {
		const key = screen.group ?? screen.id; // names are a single letter, so they're never the same as an id
		members.set(key, [...(members.get(key) ?? []), screen]);
	}
	return [...members.values()].map((list) => {
		const left = Math.min(...list.map(({ x }) => x));
		const top = Math.min(...list.map(({ y }) => y));
		const width = Math.max(...list.map((screen) => screen.x + screen.width)) - left;
		const height = Math.max(...list.map((screen) => screen.y + screen.height)) - top;
		return {
			screens: list.map((screen) => ({
				...screen,
				x: screen.x - left - width / 2,
				y: screen.y - top - height / 2,
			})),
			bounds: { x: -width / 2, y: -height / 2, width, height },
		};
	});
}

function setPattern(value: string, newRun: number) {
	pattern = value;
	run = newRun;
	scene = null; // the master chooses a new one on its next frame
	notify("pattern");
}

function setSettings(value: Settings) {
	settings = { ...value, ...unconfirmed };
	({ mazeSize, gridSize, pixelSize, tileSize, foldSize, moonSize, blockSize } = settings);
	notify("settings");
}

function setIdentifying(value: boolean) {
	if (value === identifying) return;
	identifying = value;
	notify("identify");
}

function setDrawing(value: Drawing) {
	drawing = value;
	notify("drawing");
}
loadDrawing(canvas.dataset.drawing!)
	.then((value) => setDrawing(drawing ?? value)) // unless the server already sent one
	.catch((error) => console.warn("can't load the drawing", error));

// Changes made on this screen show up here at once. Other screens get them a few times per second, so they follow
// while a slider is dragged.
const sendInterval = 100; // ms
let unsent: Partial<Settings> = {};
let unconfirmed: Partial<Settings> = {}; // also the ones that were sent. Newer than what the server sends back
let received = settings; // what the server last sent
let sendTimer: number | undefined;

export function changeSettings(changes: Partial<Settings>) {
	unsent = { ...unsent, ...changes };
	unconfirmed = { ...unconfirmed, ...changes };
	setSettings(settings);
	if (sendTimer === undefined) sendSettings();
}

function sendSettings() {
	sendTimer = undefined;
	if (!Object.keys(unsent).length) return;
	const sent = unconfirmed;
	socket.emit("settings", unsent, () => {
		if (unconfirmed !== sent) return; // there has been another change since
		unconfirmed = {};
		setSettings(received); // another device may have changed one of them in the meantime
	});
	unsent = {};
	sendTimer = window.setTimeout(sendSettings, sendInterval);
}

// Starts it on every screen, this one too. The current pattern starts again, which it needs for a new pixel size.
export const choosePattern = (name: string) => socket.emit("pattern", name);

// Back to the pattern that was playing before. The server remembers them, as shuffle and other screens choose too.
export const playPrevious = () => socket.emit("previous");

// To the next or previous look within the current pattern, if it has several.
export const stepPattern = (direction: 1 | -1) => socket.emit("step", direction);

// Shows this drawing on every screen, this one too. Tile picks it up by itself. Any other pattern makes way for
// wavefunction.
export function shareDrawing(value: Drawing) {
	socket.emit("drawing", value);
	if (pattern !== "tile") choosePattern("wavefunction");
}

// The server saves it as an image in public/wfc, as a new template or over its own one. Returns the id of that.
export async function saveImage(value: Drawing, overwrite: boolean): Promise<string> {
	const id: string | null = await socket.timeout(5000).emitWithAck("saveImage", value, overwrite);
	if (!id) throw new Error("the server couldn't save the image");
	return id;
}

// Moves a screen, this one or any other.
export function move(id: string, x: number, y: number) {
	const item = layout.screens.find((screen) => screen.id === id);
	if (item) Object.assign(item, { x, y }); // already here, before the server replies
	socket.emit("move", { id, x, y });
}

// Makes everything on a screen one percent larger or smaller.
export const changeScale = (id: string, direction: 1 | -1) => socket.emit("scale", { id, direction });

// The name of the new group, once it's in the layout.
export const addGroup = (): Promise<string> => socket.emitWithAck("addGroup");
export const removeGroup = (name: string) => socket.emit("removeGroup", name);
// Null takes the screen out of its group.
export const setGroup = (id: string, group: string | null) => socket.emit("setGroup", { id, group });

// Asks every screen to show its number, until this one no longer wants it.
let wantsNumbers = false;
export function showNumbers(on: boolean) {
	if (on === wantsNumbers) return;
	wantsNumbers = on;
	socket.emit("identify", on);
}

// The same for the grid.
let wantsGrid = false;
export function showGrid(on: boolean) {
	if (on === wantsGrid) return;
	wantsGrid = on;
	socket.emit("calibrate", on);
}

// From a point to the furthest corner of any screen, plus a bit extra. Anything that
// spreads from the point is out of sight beyond this.
export function reachFrom({ x, y }: { x: number; y: number }) {
	const distances = layout.screens.map((screen) =>
		Math.hypot(
			Math.max(Math.abs(x - screen.x), Math.abs(x - screen.x - screen.width)),
			Math.max(Math.abs(y - screen.y), Math.abs(y - screen.y - screen.height)),
		),
	);
	return Math.max(...distances) + 20;
}

// Fades from one run to the next. A copy of the last frame lies on top of the canvas and fades out, so only one pattern
// has to be drawn. Everything is slow, so it hardly shows that the copy stands still.
const fadeDuration = 2500; // ms
const previous = document.querySelector<HTMLCanvasElement>("#previous")!;
const previousContext = previous.getContext("2d")!;
let fade: { start: number; opacity: number } | null = null;

// Call this just before the first frame of the new run is drawn.
function startFade() {
	if (!fade || previous.width !== canvas.width || previous.height !== canvas.height) {
		previous.width = canvas.width;
		previous.height = canvas.height;
		previousContext.drawImage(canvas, 0, 0);
	} else {
		// Still fading, so keep what's visible: the old copy with the canvas showing through.
		previousContext.globalAlpha = 1 - fade.opacity;
		previousContext.drawImage(canvas, 0, 0);
		previousContext.globalAlpha = 1;
	}
	fade = { start: performance.now(), opacity: 1 };
	previous.style.opacity = "1";
	previous.hidden = false;
}

function updateFade() {
	if (!fade) return;
	const progress = Math.min((performance.now() - fade.start) / fadeDuration, 1);
	fade.opacity = 1 - progress * progress * (3 - 2 * progress); // starts and ends gently
	previous.style.opacity = String(fade.opacity);
	if (progress < 1) return;
	fade = null;
	previous.hidden = true;
	previous.width = previous.height = 0; // frees the memory
}

// The hue of this moment, and how bright all screens are, from 0 to 1.
function updateColor(now: number) {
	const color = currentColor(settings, now, utcOffset);
	hue = Math.round(color.hue * 10) / 10;
	setTone({ saturation: Math.round(color.saturation * 1000) / 1000 }); // so the palette isn't new with every frame
	// The grid has to be easy to see, also at night.
	const brightness = calibrating ? 1 : settings.brightness * color.brightness * sleepBrightness(settings, now);
	const opacity = String(Math.round(brightness * 1000) / 1000);
	if (stage.style.opacity !== opacity) stage.style.opacity = opacity; // the page behind it is black
	return brightness;
}

// Moves this screen's view to its place in the picture. Only the part that it returns has to be drawn.
function lookAt({ x: left, y: top }: { x: number; y: number }): Box {
	const { width, height } = paper.view.size;
	const right = left + width;
	const bottom = top + height;
	paper.view.center = new paper.Point(left + width / 2, top + height / 2);
	background.segments = [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom],
	] as any;
	return { x: left, y: top, width, height };
}

const resendInterval = 20_000; // the server replaces a master after a minute of silence (ms)

// The names have to be known before the server is, so call this right after loading.
export function play(all: Pattern<any>[]) {
	patterns = all;
	const find = (name: string) => patterns.find((item) => item.name === name);
	// Stays the same while disconnected. Null until this screen has joined.
	let offset: { x: number; y: number } | null = null;
	let groupOffset = { x: 0, y: 0 }; // the same, but from the middle of its group
	let scale = 1; // of this screen
	// What is on screen. The previous run keeps moving until the first scene of the next one is here.
	let shown: { scene: Scene; run: number } | null = null;
	let sentAt = 0; // when this screen last sent a scene

	paper.view.onFrame = () => {
		if (clockOffset === null) return;
		const now = serverTime();
		const brightness = updateColor(now);
		if (isMaster && layout.screens.length) {
			const current = find(pattern);
			const next = current?.next(scene, now);
			if (next) scene = { ...next, cut: scene?.cut };
			// Some scenes last for minutes. Sending them again shows the server that the master still works.
			if (next || (current && scene && performance.now() > sentAt + resendInterval)) {
				socket.emit("scene", scene, run);
				sentAt = performance.now();
			}
		}

		// From the top left of all screens to the top left of this one.
		const own = layout.screens.find(({ id }) => id === socket.id);
		if (own) offset = { x: own.x - layout.bounds.x, y: own.y - layout.bounds.y };
		// This scales every pattern: from here on, the size of the view is in pixels of the shared canvas.
		if (own && own.scale !== scale) paper.view.zoom = scale = own.scale;
		const inGroup = groups.flatMap(({ screens }) => screens).find(({ id }) => id === socket.id);
		if (inGroup) groupOffset = { x: inGroup.x, y: inGroup.y };
		if (!offset || !layout.bounds.width) return;
		if (brightness === 0) {
			shown = null; // so there's no old picture to fade from after waking up
			return;
		}
		updateFade();
		grid.items.visible = calibrating;
		if (calibrating) {
			for (const { items } of patterns) items.visible = false;
			background.fillColor = new paper.Color("#222");
			grid.draw(lookAt(offset));
			return;
		}
		if (scene) {
			if (shown && (shown.run !== run || shown.scene.cut !== scene.cut)) startFade();
			shown = { scene, run };
		}
		if (!shown) return;

		const current = shown.scene;
		const playing = find(current.pattern);
		const view = lookAt(playing?.grouped ? groupOffset : offset);
		for (const { name, items } of patterns) items.visible = name === current.pattern;
		playing?.draw(current, now, view);
	};
}
