// The shared canvas: connects to the server, tracks the master, clock and layout, and plays the
// patterns. Each pattern is a file in ./patterns that only chooses and draws its own scene.
import paper from "paper";
import { io } from "socket.io-client";
import { loadTemplate, newDrawing, type Drawing } from "./drawing";
import { isEditorOpen, openEditor } from "./editor";
import { deleteDrawing, getDrawing, listDrawings, saveDrawing } from "./storage";

// Top left corner and size, in CSS pixels of the shared canvas.
export type Box = { x: number; y: number; width: number; height: number };
type Layout = { screens: (Box & { id: string })[]; bounds: Box; center: { x: number; y: number } };

// The random choices of a pattern, shared with every screen. Each pattern adds its own.
type Scene = { pattern: string };
export type Pattern<S extends Scene> = {
	name: S["pattern"]; // also its value in the dropdown
	// Everything it draws, except the background. Only visible while the pattern is showing.
	items: paper.Item;
	// Master only, every frame: the next scene, or null to keep the current one.
	next(current: S | null, now: number): S | null;
	// Draws in shared canvas coordinates. The view is the part this screen looks at.
	draw(scene: S, now: number, view: Box): void;
};

const role = document.querySelector<HTMLElement>("#role")!;
const panel = document.querySelector<HTMLElement>("#panel")!;
const layoutMap = document.querySelector<HTMLElement>("#layout")!;
const centerMark = document.querySelector<HTMLElement>("#center")!;
const slider = document.querySelector<HTMLInputElement>("#hue")!;
const gridSizeSlider = document.querySelector<HTMLInputElement>("#grid-size")!;
const drawingTools = document.querySelector<HTMLElement>("#drawing-tools")!;
const drawingSelect = document.querySelector<HTMLSelectElement>("#drawing")!;
const templateOptions = [...drawingSelect.options]; // the page only has the templates
const savedGroup = document.querySelector<HTMLOptGroupElement>("#saved-drawings")!;
const pixelSizeSlider = document.querySelector<HTMLInputElement>("#pixel-size")!;
const editButton = document.querySelector<HTMLButtonElement>("#edit-drawing")!;
const newButton = document.querySelector<HTMLButtonElement>("#new-drawing")!;
const resetButton = document.querySelector<HTMLButtonElement>("#reset-drawing")!;
const deleteButton = document.querySelector<HTMLButtonElement>("#delete-drawing")!;
const patternSelect = document.querySelector<HTMLSelectElement>("#pattern")!;
const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
paper.setup(canvas);

export const background = new paper.Path({ closed: true });

const socket = io(`http://${location.hostname}:3000/paper`);
let pattern = "curtain"; // chosen in the dropdown, on any screen
let scene: Scene | null = null; // what the current pattern last chose
export let hue = 0; // chosen with the slider, on any screen
export let gridSize = 300; // the same, but only for arms. In CSS pixels
export let pixelSize = 40; // the same, but only for wave. In CSS pixels
// Also shared, but only for wave. Null until it has loaded.
export let drawing: Drawing | null = null;
loadDrawing(templateOptions[0].value)
	.then((value) => setDrawing(drawing ?? value)) // unless the server already sent one
	.catch((error) => console.warn("can't load the drawing", error));
let master: string | undefined;
let isMaster = false;

// Clocks differ between devices, so everyone uses the server's.
let clockOffset: number | null = null;
const serverTime = () => performance.now() + clockOffset!;

async function syncClock() {
	let fastest = Infinity;
	for (let i = 0; i < 8; i++) {
		const sent = performance.now();
		const time: number = await socket.emitWithAck("time");
		const roundTrip = performance.now() - sent;
		// The fastest reply is the most accurate. Assume half of it was the way back.
		if (roundTrip < fastest) {
			fastest = roundTrip;
			clockOffset = time + roundTrip / 2 - performance.now();
		}
	}
}

// Lets the server put this screen back in its place after a reload.
const tab = sessionStorage.getItem("tab") ?? Math.random().toString(36).slice(2);
sessionStorage.setItem("tab", tab);

function register() {
	// Hidden pages stop animating, so they can't be the master.
	if (!socket.connected || clockOffset === null || document.hidden) return;
	socket.emit("register", { width: window.innerWidth, height: window.innerHeight, tab });
}

async function join() {
	await syncClock();
	register();
}

socket.on("connect", () => join().catch(console.warn));
socket.on("disconnect", () => {
	isMaster = false;
	role.textContent = "disconnected";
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
	scene: Scene | null;
	hue: number;
	gridSize: number;
	pixelSize: number;
	drawing: Drawing | null; // null until someone chooses or edits one
};
socket.on("state", (state: State) => {
	master = state.master;
	isMaster = master === socket.id;
	setPattern(state.pattern);
	scene = state.scene;
	setHue(state.hue);
	setGridSize(state.gridSize);
	setPixelSize(state.pixelSize);
	if (state.drawing) setDrawing(state.drawing);
});
socket.on("scene", (value: Scene) => (scene = value));
socket.on("pattern", (value: string) => {
	setPattern(value);
	scene = null; // the master chooses a new one on its next frame
});
socket.on("hue", setHue);
socket.on("gridSize", setGridSize);
socket.on("pixelSize", setPixelSize);
socket.on("drawing", setDrawing);

function setPattern(value: string) {
	pattern = value;
	patternSelect.value = value;
	gridSizeSlider.hidden = value !== "arms";
	pixelSizeSlider.hidden = value !== "wave";
	drawingTools.hidden = value !== "wave";
}

function setHue(value: number) {
	hue = value;
	slider.value = String(value);
}

function setGridSize(value: number) {
	gridSize = value;
	gridSizeSlider.value = String(value);
}

function setPixelSize(value: number) {
	pixelSize = value;
	pixelSizeSlider.value = String(value);
}

patternSelect.addEventListener("change", () => {
	socket.emit("pattern", patternSelect.value);
	patternSelect.blur(); // or the spacebar would open it again
});
// The spacebar starts the current pattern again on every screen, by choosing it once more.
document.addEventListener("keydown", (event) => {
	if (event.code !== "Space" || event.repeat || event.target instanceof HTMLSelectElement) return;
	event.preventDefault();
	socket.emit("pattern", pattern);
});
// Sent when a slider is released. The server sends it back to every screen, this one too.
slider.addEventListener("change", () => socket.emit("hue", slider.valueAsNumber));
gridSizeSlider.addEventListener("change", () => socket.emit("gridSize", gridSizeSlider.valueAsNumber));
pixelSizeSlider.addEventListener("change", () => {
	socket.emit("pixelSize", pixelSizeSlider.valueAsNumber);
	socket.emit("pattern", "wave"); // starts it again, with the new size
});

// The version saved on this device, or else the original template.
async function loadDrawing(id: string): Promise<Drawing> {
	const saved = await getDrawing(id).catch((error) => console.warn("can't read saved drawings", error));
	return saved ?? loadTemplate(id);
}

function setDrawing(value: Drawing) {
	drawing = value;
	updateDrawingTools().catch((error) => console.warn("can't list the drawings", error));
}

async function updateDrawingTools() {
	const saved = await listDrawings();
	if (!drawing) return;
	const { id } = drawing;
	const isTemplate = (id: string) => templateOptions.some((option) => option.value === id);
	const own = saved.filter((item) => !isTemplate(item.id));
	// It can also come from another device, and then it isn't saved on this one.
	if (!isTemplate(id) && !own.some((item) => item.id === id)) own.push(drawing);
	savedGroup.textContent = "";
	own.forEach((item) => savedGroup.append(new Option(item.name, item.id)));
	drawingSelect.value = id;
	const isSaved = saved.some((item) => item.id === id);
	resetButton.hidden = !isSaved || !isTemplate(id);
	deleteButton.hidden = !isSaved || isTemplate(id);
}

// Shows it on every screen, this one too.
function shareDrawing(value: Drawing) {
	socket.emit("drawing", value);
	socket.emit("pattern", "wave"); // starts it again, with the new drawing
}

function editDrawing(original: Drawing) {
	openEditor(original, hue, async (edited) => {
		await saveDrawing(edited).catch((error) => console.warn("can't save the drawing", error));
		shareDrawing(edited);
	});
}

drawingSelect.addEventListener("change", async () => {
	const id = drawingSelect.value;
	drawingSelect.blur(); // or the spacebar would open it again
	// One from another device isn't saved here, but then it's also the current one.
	shareDrawing(drawing?.id === id ? drawing : await loadDrawing(id));
});
editButton.addEventListener("click", () => drawing && editDrawing(drawing));
newButton.addEventListener("click", () => {
	// One more than the highest, as earlier ones can be deleted.
	const numbers = [...savedGroup.children].map((option) => Number(option.textContent!.replace("Drawing ", "")));
	editDrawing(newDrawing(`Drawing ${Math.max(0, ...numbers) + 1}`));
});
resetButton.addEventListener("click", async () => {
	if (!drawing) return;
	const { id } = drawing;
	await deleteDrawing(id);
	shareDrawing(await loadTemplate(id));
});
deleteButton.addEventListener("click", async () => {
	if (!drawing || !confirm(`Delete ${drawing.name}?`)) return;
	await deleteDrawing(drawing.id);
	shareDrawing(await loadDrawing(templateOptions[0].value));
});

// Tapping the canvas opens or closes the panel.
canvas.addEventListener("click", () => {
	panel.hidden = !panel.hidden;
	drawLayout();
});
// Escape closes it too, unless the editor is open on top of it.
document.addEventListener("keydown", (event) => {
	if (event.key === "Escape" && !isEditorOpen()) panel.hidden = true;
});

// The layout: every screen as a small rectangle that can be dragged. The server keeps
// the positions and sends them to every screen on each change.
export let layout: Layout = { screens: [], bounds: { x: 0, y: 0, width: 0, height: 0 }, center: { x: 0, y: 0 } };
let drag: { id: string; pointer: number; grabX: number; grabY: number; x: number; y: number } | null = null;
// From the top left of all screens to the top left of this one.
let offset: { x: number; y: number } | null = null;
let zoom = { scale: 1, x: 0, y: 0 }; // x and y are the point in the middle of the map
const boxes = new Map<string, HTMLElement>();

// What can be dragged: a screen or the centre point.
const findItem = (id?: string) => (id === "center" ? layout.center : layout.screens.find((screen) => screen.id === id));

// Sent right after "state", so the master is already up to date.
socket.on("layout", (value: Layout) => {
	layout = value;
	// The finger is ahead of the server.
	const dragged = findItem(drag?.id);
	if (drag && dragged) Object.assign(dragged, { x: drag.x, y: drag.y });

	const index = layout.screens.findIndex(({ id }) => id === socket.id);
	if (index === -1) role.textContent = "";
	else {
		const { x, y } = layout.screens[index];
		offset = { x: x - layout.bounds.x, y: y - layout.bounds.y };
		role.textContent = `${index + 1}: ${Math.round(offset.x)}, ${Math.round(offset.y)}${isMaster ? " (master)" : ""}`;
	}
	drawLayout();
});

function drawLayout() {
	if (panel.hidden) return;
	const { clientWidth, clientHeight } = layoutMap;
	const { screens, bounds, center } = layout;
	// Fit all screens and the centre point, with room to drag. Not during a drag, or they'd move under the finger.
	if (!drag && screens.length) {
		const left = Math.min(bounds.x, center.x);
		const top = Math.min(bounds.y, center.y);
		const right = Math.max(bounds.x + bounds.width, center.x);
		const bottom = Math.max(bounds.y + bounds.height, center.y);
		const fit = Math.min(clientWidth / (right - left), clientHeight / (bottom - top));
		zoom = { scale: fit * 0.7, x: (left + right) / 2, y: (top + bottom) / 2 };
	}
	centerMark.style.left = `${clientWidth / 2 + (center.x - zoom.x) * zoom.scale}px`;
	centerMark.style.top = `${clientHeight / 2 + (center.y - zoom.y) * zoom.scale}px`;
	for (const [id, box] of boxes) {
		if (screens.some((screen) => screen.id === id)) continue;
		box.remove();
		boxes.delete(id);
	}
	screens.forEach(({ id, x, y, width, height }, index) => {
		let box = boxes.get(id);
		if (!box) {
			box = document.createElement("div");
			box.dataset.id = id;
			boxes.set(id, box);
			layoutMap.append(box);
		}
		box.textContent = `${index + 1}${id === master ? " ★" : ""}`;
		box.className = id === socket.id ? "screen own" : "screen";
		box.style.width = `${width * zoom.scale}px`;
		box.style.height = `${height * zoom.scale}px`;
		box.style.left = `${clientWidth / 2 + (x - zoom.x) * zoom.scale}px`;
		box.style.top = `${clientHeight / 2 + (y - zoom.y) * zoom.scale}px`;
	});
}

layoutMap.addEventListener("pointerdown", (event) => {
	const box = event.target as HTMLElement;
	const id = box.dataset.id;
	const item = findItem(id);
	if (drag || !id || !item) return;
	box.setPointerCapture(event.pointerId);
	const { x, y } = item;
	drag = {
		id,
		pointer: event.pointerId,
		grabX: x - event.clientX / zoom.scale,
		grabY: y - event.clientY / zoom.scale,
		x,
		y,
	};
});
layoutMap.addEventListener("pointermove", (event) => {
	if (event.pointerId !== drag?.pointer) return;
	drag.x = drag.grabX + event.clientX / zoom.scale;
	drag.y = drag.grabY + event.clientY / zoom.scale;
	const { id, x, y } = drag;
	const item = findItem(id);
	if (item) Object.assign(item, { x, y });
	drawLayout();
	socket.emit("move", { id, x, y });
});
// On the document, because that's where it fires if the dragged screen leaves mid-drag.
document.addEventListener("lostpointercapture", endDrag);
function endDrag(event: PointerEvent) {
	if (event.pointerId !== drag?.pointer) return;
	drag = null;
	drawLayout();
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

export function play(patterns: Pattern<any>[]) {
	const find = (name: string) => patterns.find((item) => item.name === name);

	paper.view.onFrame = () => {
		if (clockOffset === null) return;
		const now = serverTime();
		if (isMaster && layout.screens.length) {
			const current = scene?.pattern === pattern ? scene : null;
			const next = find(pattern)?.next(current, now);
			if (next) {
				scene = next;
				socket.emit("scene", scene);
			}
		}
		if (!scene || !offset || !layout.bounds.width) return;

		const { width, height } = paper.view.size;
		// Everything is drawn in shared canvas coordinates. Only the part this screen
		// looks at is needed.
		const { x: left, y: top } = offset;
		const right = left + width;
		const bottom = top + height;
		paper.view.center = new paper.Point(left + width / 2, top + height / 2);
		background.segments = [
			[left, top],
			[right, top],
			[right, bottom],
			[left, bottom],
		] as any;

		for (const { name, items } of patterns) items.visible = name === scene.pattern;
		find(scene.pattern)?.draw(scene, now, { x: left, y: top, width, height });
	};
}
