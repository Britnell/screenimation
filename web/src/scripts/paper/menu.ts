// The panel that opens with a tap on the canvas: the layout of the screens and everything that can be set.
import { catalog } from "./catalog";
import {
	changeSettings,
	choosePattern,
	drawing,
	hue,
	isConnected,
	layout,
	master,
	move,
	onChange,
	ownId,
	pattern,
	settings,
	shareDrawing,
} from "./canvas";
import { loadTemplate, newDrawing, type Drawing } from "./drawing";
import { isEditorOpen, openEditor } from "./editor";
import { deleteDrawing, listDrawings, loadDrawing, saveDrawing } from "./storage";

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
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

for (const entry of catalog) patternSelect.append(new Option(entry.label, entry.pattern.name));

onChange((change) => {
	if (change === "settings") showSettings();
	if (change === "pattern") showPattern();
	if (change === "drawing") {
		updateDrawingTools().catch((error) => console.warn("can't list the drawings", error));
	}
	if (change === "layout") {
		// The finger is ahead of the server.
		const dragged = findItem(drag?.id);
		if (drag && dragged) Object.assign(dragged, { x: drag.x, y: drag.y });
		drawLayout();
	}
	showRole();
});

function showSettings() {
	slider.value = String(settings.hue);
	gridSizeSlider.value = String(settings.gridSize);
	pixelSizeSlider.value = String(settings.pixelSize);
}

function showPattern() {
	patternSelect.value = pattern;
	const options = catalog.find((entry) => entry.pattern.name === pattern)?.options ?? [];
	gridSizeSlider.hidden = !options.includes("gridSize");
	pixelSizeSlider.hidden = !options.includes("pixelSize");
	drawingTools.hidden = !options.includes("drawing");
}

function showRole() {
	const index = layout.screens.findIndex(({ id }) => id === ownId());
	if (!isConnected()) role.textContent = "disconnected";
	else if (index === -1) role.textContent = "";
	else {
		const x = Math.round(layout.screens[index].x - layout.bounds.x);
		const y = Math.round(layout.screens[index].y - layout.bounds.y);
		role.textContent = `${index + 1}: ${x}, ${y}${master === ownId() ? " (master)" : ""}`;
	}
}

patternSelect.addEventListener("change", () => {
	choosePattern(patternSelect.value);
	patternSelect.blur(); // or the spacebar would open it again
});
// The spacebar starts the current pattern again on every screen, by choosing it once more.
document.addEventListener("keydown", (event) => {
	if (event.code !== "Space" || event.repeat || event.target instanceof HTMLSelectElement) return;
	event.preventDefault();
	choosePattern(pattern);
});
slider.addEventListener("input", () => changeSettings({ hue: slider.valueAsNumber }));
gridSizeSlider.addEventListener("input", () => changeSettings({ gridSize: gridSizeSlider.valueAsNumber }));
// Only when it's released, because wave has to start again.
pixelSizeSlider.addEventListener("change", () => {
	changeSettings({ pixelSize: pixelSizeSlider.valueAsNumber });
	choosePattern("wave");
});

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
let drag: { id: string; pointer: number; grabX: number; grabY: number; x: number; y: number } | null = null;
let zoom = { scale: 1, x: 0, y: 0 }; // x and y are the point in the middle of the map
const boxes = new Map<string, HTMLElement>();

// What can be dragged: a screen or the centre point.
const findItem = (id?: string) => (id === "center" ? layout.center : layout.screens.find((screen) => screen.id === id));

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
		box.className = id === ownId() ? "screen own" : "screen";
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
	move(drag.id, drag.x, drag.y);
	drawLayout();
});
// On the document, because that's where it fires if the dragged screen leaves mid-drag.
document.addEventListener("lostpointercapture", endDrag);
function endDrag(event: PointerEvent) {
	if (event.pointerId !== drag?.pointer) return;
	drag = null;
	drawLayout();
}
