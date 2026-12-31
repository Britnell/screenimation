// The pixel editor: a pencil, tools that fill, copy, cut and paste an area, and five colours. The page needs components/PixelEditor.astro.
import { resizeDrawing, shadeColors, type Drawing } from "./drawing";

const editor = document.querySelector<HTMLElement>("#editor")!;
const canvas = editor.querySelector<HTMLCanvasElement>("canvas")!; // one canvas pixel per pixel of the drawing
const context = canvas.getContext("2d")!;
const swatches = [...editor.querySelectorAll<HTMLButtonElement>(".swatch")]; // from dark to bright, each with its shade
const shadeIn = (swatch: HTMLElement) => Number(swatch.dataset.shade);
const toolButtons = [...editor.querySelectorAll<HTMLButtonElement>("[data-tool]")]; // all except the pencil
const pasteButton = editor.querySelector<HTMLButtonElement>('[data-tool="paste"]')!;
const sizeSelect = editor.querySelector<HTMLSelectElement>("#editor-size")!;
const removeButton = editor.querySelector<HTMLButtonElement>("#editor-remove")!;
const imageButton = editor.querySelector<HTMLButtonElement>("#editor-image")!;
const sizes = [...sizeSelect.options];

type Tool = "pencil" | "area" | "copy" | "cut" | "paste";

let drawing: Drawing = { id: "", name: "", width: 1, height: 1, shades: [0] };
let colors: string[] = [];
let shade = 0; // that the tools draw with
let opened = drawing; // what it looked like when the editor opened
let onDone: (drawing: Drawing) => void = () => {};
let image: Drawing | undefined; // what the image of a template looks like. The user's own drawings have none
let onSaveImage: (drawing: Drawing) => Promise<void> = async () => {};
// The button to delete the drawing, or to go back to the original of a template. Not every drawing has one.
type Removal = { label: string; remove: () => void };
let removal: Removal | undefined;
// x and y are the last pixel. The second press on an area always finishes it.
let stroke: { pointer: number; x: number; y: number; second: boolean } | null = null;
let tool: Tool = "pencil";
// What was copied or cut last. It's kept when the editor closes, to paste it into another drawing.
let clip: { width: number; height: number; shades: number[] } | null = null;
let corner: { x: number; y: number } | null = null; // where the area starts, once it has been pressed
// The pixels that show what would be drawn or copied. Without a shade of their own, they get the selected one.
let preview: { i: number; shade?: number }[] = [];
const maxUndos = 10;
let history: Drawing[] = []; // the drawing before each of the last changes, oldest first
let latest = drawing; // a copy of the drawing after the last change

const copy = (original: Drawing): Drawing => ({ ...original, shades: [...original.shades] });

// Edits a copy. It's only passed on when the user taps Done.
export function openEditor(
	original: Drawing,
	hue: number,
	done: (drawing: Drawing) => void,
	saveImage: (drawing: Drawing) => Promise<void>,
	canRemove?: Removal,
	savedImage?: Drawing,
) {
	image = savedImage;
	drawing = copy(original);
	latest = copy(original);
	opened = original;
	history = [];
	colors = shadeColors(hue);
	onDone = done;
	onSaveImage = saveImage;
	imageButton.textContent = image ? "Overwrite image" : "Save image";
	removal = canRemove;
	askToRemove(false);
	drawAll();
	// Templates can have other sizes, so add theirs to the list.
	const size = `${drawing.width}×${drawing.height}`;
	sizeSelect.textContent = "";
	sizeSelect.append(...sizes);
	if (!sizes.some((option) => option.value === size)) sizeSelect.prepend(new Option(size));
	sizeSelect.value = size;
	swatches.forEach((swatch) => (swatch.style.background = colors[shadeIn(swatch)]));
	selectShade(shade);
	editor.hidden = false;
}

export const isEditorOpen = () => !editor.hidden;

export const isSame = (a: Drawing, b: Drawing) =>
	a.width === b.width && a.height === b.height && a.shades.every((value, i) => value === b.shades[i]);

function close() {
	stroke = null;
	clearTimeout(confirmTimer);
	editor.hidden = true;
}

// Call after every finished change, so that it can be undone. Does nothing if no pixel is different.
function remember() {
	updateImageButton();
	if (isSame(drawing, latest)) return;
	history = [...history, latest].slice(-maxUndos);
	latest = copy(drawing);
}

function undo() {
	// An area that was only started isn't a change yet, so just drop it.
	if (corner) return cancelArea();
	const previous = history.pop();
	if (!previous) return;
	latest = previous;
	drawing = copy(previous);
	sizeSelect.value = `${drawing.width}×${drawing.height}`;
	drawAll();
}

// There's nothing to save if it looks the same as its image.
function updateImageButton() {
	imageButton.hidden = image !== undefined && isSame(drawing, image);
}

function drawAll() {
	updateImageButton();
	corner = null;
	preview = [];
	canvas.width = drawing.width;
	canvas.height = drawing.height;
	drawing.shades.forEach((_, i) => drawPixel(i));
}

function drawPixel(i: number) {
	context.fillStyle = colors[drawing.shades[i]];
	context.fillRect(i % drawing.width, Math.floor(i / drawing.width), 1, 1);
}

function selectShade(value: number) {
	shade = value;
	swatches.forEach((swatch) => swatch.setAttribute("aria-pressed", String(shadeIn(swatch) === shade)));
	setPreview(preview); // in the new colour
}

function setPreview(pixels: typeof preview) {
	preview.forEach(({ i }) => drawPixel(i)); // removes the old one
	preview = pixels;
	context.globalAlpha = 0.6;
	preview.forEach((pixel) => {
		// Grey when copying or cutting, as that doesn't draw with the selected colour.
		context.fillStyle = tool === "copy" || tool === "cut" ? "#888" : colors[pixel.shade ?? shade];
		context.fillRect(pixel.i % drawing.width, Math.floor(pixel.i / drawing.width), 1, 1);
	});
	context.globalAlpha = 1;
}

function cancelArea() {
	corner = null;
	setPreview([]);
}

function selectTool(value: Tool) {
	if (value === "paste" && !clip) return;
	tool = value;
	stroke = null;
	cancelArea();
	toolButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tool === tool)));
}

// Selecting a tool again goes back to the pencil.
const toggleTool = (value: Tool) => selectTool(tool === value ? "pencil" : value);

const selectsArea = () => tool === "area" || tool === "copy" || tool === "cut";

// The position in the list of shades, or null outside the drawing.
const indexOf = (x: number, y: number) =>
	x < 0 || y < 0 || x >= drawing.width || y >= drawing.height ? null : y * drawing.width + x;

function paint(x: number, y: number) {
	const i = indexOf(x, y);
	if (i === null) return;
	drawing.shades[i] = shade;
	drawPixel(i);
}

// The pixel under the pointer. The drawing is centred in the canvas element, with space around it.
function pixelAt(event: PointerEvent) {
	const box = canvas.getBoundingClientRect();
	const scale = Math.min(box.width / drawing.width, box.height / drawing.height);
	return {
		x: Math.floor((event.clientX - box.left - box.width / 2) / scale + drawing.width / 2),
		y: Math.floor((event.clientY - box.top - box.height / 2) / scale + drawing.height / 2),
	};
}

// The copied pixels, with their middle at x and y. Leaves out what's outside the drawing.
function clipAt(x: number, y: number) {
	const pixels: typeof preview = [];
	if (!clip) return pixels;
	const { width, height, shades } = clip;
	const left = x - Math.floor(width / 2);
	const top = y - Math.floor(height / 2);
	shades.forEach((shade, n) => {
		const i = indexOf(left + (n % width), top + Math.floor(n / width));
		if (i !== null) pixels.push({ i, shade });
	});
	return pixels;
}

// What would be pasted, the area from the corner to the pointer, or else just the pixel under the mouse.
function showPreview(event: PointerEvent) {
	const { x, y } = pixelAt(event);
	const hovers = event.pointerType !== "touch"; // a finger can't
	if (tool === "paste") {
		setPreview(stroke || hovers ? clipAt(x, y) : []);
		return;
	}
	if (!corner) {
		const i = hovers ? indexOf(x, y) : null;
		setPreview(i === null ? [] : [{ i }]);
		return;
	}
	// Outside the drawing, the area ends at the edge.
	const endX = Math.min(Math.max(x, 0), drawing.width - 1);
	const endY = Math.min(Math.max(y, 0), drawing.height - 1);
	const pixels: typeof preview = [];
	for (let row = Math.min(corner.y, endY); row <= Math.max(corner.y, endY); row++) {
		for (let column = Math.min(corner.x, endX); column <= Math.max(corner.x, endX); column++) {
			pixels.push({ i: row * drawing.width + column });
		}
	}
	setPreview(pixels);
}

// Copies the pixels in the preview, which are a full rectangle, row by row.
function copyArea() {
	const width = (preview[preview.length - 1].i % drawing.width) - (preview[0].i % drawing.width) + 1;
	clip = { width, height: preview.length / width, shades: preview.map(({ i }) => drawing.shades[i]) };
	pasteButton.disabled = false;
}

canvas.addEventListener("pointerdown", (event) => {
	if (stroke || event.button !== 0) return;
	const { x, y } = pixelAt(event);
	if (selectsArea() && !corner && indexOf(x, y) === null) return;
	canvas.setPointerCapture(event.pointerId);
	stroke = { pointer: event.pointerId, x, y, second: corner !== null };
	if (tool === "pencil") {
		paint(x, y);
		return;
	}
	if (selectsArea()) corner ??= { x, y };
	showPreview(event);
});
canvas.addEventListener("pointermove", (event) => {
	if (stroke && event.pointerId !== stroke.pointer) return;
	showPreview(event);
	if (!stroke || tool !== "pencil") return;
	const { x, y } = pixelAt(event);
	// A fast pointer skips pixels, so draw a line from the last one.
	const steps = Math.max(Math.abs(x - stroke.x), Math.abs(y - stroke.y));
	for (let i = 1; i <= steps; i++) {
		paint(Math.round(stroke.x + ((x - stroke.x) * i) / steps), Math.round(stroke.y + ((y - stroke.y) * i) / steps));
	}
	stroke.x = x;
	stroke.y = y;
});
// Pastes, or uses the area after a drag. After a click on one pixel, it waits for a second press instead.
canvas.addEventListener("pointerup", (event) => {
	if (event.pointerId !== stroke?.pointer || tool === "pencil") return;
	if (selectsArea() && !corner) return; // it was cancelled
	showPreview(event);
	if (corner && preview.length === 1 && !stroke.second) return;
	if (tool === "copy" || tool === "cut") {
		copyArea();
		if (tool === "cut") preview.forEach(({ i }) => (drawing.shades[i] = 0));
		selectTool("paste"); // so the next press puts it somewhere
	} else {
		preview.forEach((pixel) => (drawing.shades[pixel.i] = pixel.shade ?? shade));
	}
	corner = null;
	stroke = null;
	showPreview(event);
});
canvas.addEventListener("pointercancel", (event) => {
	if (event.pointerId === stroke?.pointer) cancelArea();
});
canvas.addEventListener("pointerleave", () => {
	if (!corner) setPreview([]);
});
canvas.addEventListener("lostpointercapture", (event) => {
	if (event.pointerId === stroke?.pointer) stroke = null;
	remember();
});

swatches.forEach((swatch) => swatch.addEventListener("click", () => selectShade(shadeIn(swatch))));
document.addEventListener("keydown", (event) => {
	if (editor.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.key === "Escape") {
		event.preventDefault(); // so the menu stays open
		if (corner) cancelArea();
		else if (tool !== "pencil") selectTool("pencil");
		else if (isSame(drawing, opened) || confirm("Close without saving your changes?")) close();
		return;
	}
	const swatch = swatches[Number(event.key) - 1];
	if (swatch) selectShade(shadeIn(swatch));
	if (event.repeat || stroke) return;
	const key = event.key.toLowerCase(); // also with caps lock
	if (key === "z") undo();
	if (key === "a") toggleTool("area");
	if (key === "c") toggleTool("copy");
	if (key === "x") toggleTool("cut");
	// Doesn't go back to the pencil, as pasting is already selected after copying.
	if (key === "v" && tool !== "paste") selectTool("paste");
});
toolButtons.forEach((button) => button.addEventListener("click", () => toggleTool(button.dataset.tool as Tool)));
editor.querySelector("#editor-clear")!.addEventListener("click", () => {
	drawing.shades.fill(0);
	drawAll();
	remember();
});
sizeSelect.addEventListener("change", () => {
	const [width, height] = sizeSelect.value.split("×").map(Number);
	drawing = resizeDrawing(drawing, width, height);
	drawAll();
	remember();
	sizeSelect.blur(); // or the spacebar would open it again
});
// Takes a second tap, as it can't be undone.
let confirmTimer: number | undefined;
let asking = false;
function askToRemove(ask: boolean) {
	clearTimeout(confirmTimer);
	asking = ask;
	removeButton.hidden = !removal;
	removeButton.textContent = ask ? "Tap again to confirm" : (removal?.label ?? "");
	if (ask) confirmTimer = window.setTimeout(() => askToRemove(false), 4000);
}
removeButton.addEventListener("click", () => {
	if (!asking) return askToRemove(true);
	close();
	removal?.remove();
});
// Stays open if it fails, so the drawing isn't lost.
imageButton.addEventListener("click", async () => {
	imageButton.disabled = true;
	try {
		await onSaveImage(copy(drawing));
		close();
	} catch (error) {
		console.warn("can't save the image", error);
		imageButton.textContent = "Couldn't save, try again";
	}
	imageButton.disabled = false;
});
editor.querySelector("#editor-cancel")!.addEventListener("click", close);
editor.querySelector("#editor-done")!.addEventListener("click", () => {
	close();
	onDone(drawing);
});
