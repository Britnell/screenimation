// The pixel editor: a pencil, a tool that fills an area, and three colours. The page needs components/PixelEditor.astro.
import { resizeDrawing, shadeColors, type Drawing } from "./drawing";

const editor = document.querySelector<HTMLElement>("#editor")!;
const canvas = editor.querySelector<HTMLCanvasElement>("canvas")!; // one canvas pixel per pixel of the drawing
const context = canvas.getContext("2d")!;
const swatches = [...editor.querySelectorAll<HTMLButtonElement>(".swatch")]; // in the order of the shades
const areaButton = editor.querySelector<HTMLButtonElement>("#editor-area")!;
const sizeSelect = editor.querySelector<HTMLSelectElement>("#editor-size")!;
const sizes = [...sizeSelect.options];

let drawing: Drawing = { id: "", name: "", width: 1, height: 1, shades: [0] };
let colors: string[] = [];
let shade = 0; // that the tools draw with
let onDone: (drawing: Drawing) => void = () => {};
// x and y are the last pixel. The second press on an area always finishes it.
let stroke: { pointer: number; x: number; y: number; second: boolean } | null = null;
let filling = false; // whether the area tool is selected, instead of the pencil
let corner: { x: number; y: number } | null = null; // where the area starts, once it has been pressed
let preview: number[] = []; // the pixels that show what would be drawn

// Edits a copy. It's only passed on when the user taps Done.
export function openEditor(original: Drawing, hue: number, done: (drawing: Drawing) => void) {
	drawing = { ...original, shades: [...original.shades] };
	colors = shadeColors(hue);
	onDone = done;
	drawAll();
	// Templates can have other sizes, so add theirs to the list.
	const size = `${drawing.width}×${drawing.height}`;
	sizeSelect.replaceChildren(...sizes);
	if (!sizes.some((option) => option.value === size)) sizeSelect.prepend(new Option(size));
	sizeSelect.value = size;
	swatches.forEach((swatch, i) => (swatch.style.background = colors[i]));
	selectShade(shade);
	editor.hidden = false;
}

export const isEditorOpen = () => !editor.hidden;

function close() {
	stroke = null;
	editor.hidden = true;
}

function drawAll() {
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
	swatches.forEach((swatch, i) => swatch.setAttribute("aria-pressed", String(i === shade)));
	setPreview(preview); // in the new colour
}

function setPreview(pixels: number[]) {
	preview.forEach(drawPixel); // removes the old one
	preview = pixels;
	context.globalAlpha = 0.6;
	context.fillStyle = colors[shade];
	preview.forEach((i) => context.fillRect(i % drawing.width, Math.floor(i / drawing.width), 1, 1));
	context.globalAlpha = 1;
}

function cancelArea() {
	corner = null;
	setPreview([]);
}

function selectTool(area: boolean) {
	filling = area;
	stroke = null;
	cancelArea();
	areaButton.setAttribute("aria-pressed", String(filling));
}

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

// The area from the corner to the pointer, or else just the pixel under the mouse.
function showPreview(event: PointerEvent) {
	const { x, y } = pixelAt(event);
	if (!corner) {
		const i = event.pointerType === "touch" ? null : indexOf(x, y); // a finger can't hover
		setPreview(i === null ? [] : [i]);
		return;
	}
	// Outside the drawing, the area ends at the edge.
	const endX = Math.min(Math.max(x, 0), drawing.width - 1);
	const endY = Math.min(Math.max(y, 0), drawing.height - 1);
	const pixels: number[] = [];
	for (let row = Math.min(corner.y, endY); row <= Math.max(corner.y, endY); row++) {
		for (let column = Math.min(corner.x, endX); column <= Math.max(corner.x, endX); column++) {
			pixels.push(row * drawing.width + column);
		}
	}
	setPreview(pixels);
}

canvas.addEventListener("pointerdown", (event) => {
	if (stroke || event.button !== 0) return;
	const { x, y } = pixelAt(event);
	if (filling && !corner && indexOf(x, y) === null) return;
	canvas.setPointerCapture(event.pointerId);
	stroke = { pointer: event.pointerId, x, y, second: corner !== null };
	if (filling) {
		corner ??= { x, y };
		showPreview(event);
	} else {
		paint(x, y);
	}
});
canvas.addEventListener("pointermove", (event) => {
	if (stroke && event.pointerId !== stroke.pointer) return;
	showPreview(event);
	if (!stroke || filling) return;
	const { x, y } = pixelAt(event);
	// A fast pointer skips pixels, so draw a line from the last one.
	const steps = Math.max(Math.abs(x - stroke.x), Math.abs(y - stroke.y));
	for (let i = 1; i <= steps; i++) {
		paint(
			Math.round(stroke.x + ((x - stroke.x) * i) / steps),
			Math.round(stroke.y + ((y - stroke.y) * i) / steps),
		);
	}
	stroke.x = x;
	stroke.y = y;
});
// Fills the area after a drag. After a click on one pixel, it waits for a second press instead.
canvas.addEventListener("pointerup", (event) => {
	if (event.pointerId !== stroke?.pointer || !corner) return;
	showPreview(event);
	if (preview.length === 1 && !stroke.second) return;
	preview.forEach((i) => (drawing.shades[i] = shade));
	corner = null;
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
});

swatches.forEach((swatch, i) => swatch.addEventListener("click", () => selectShade(i)));
document.addEventListener("keydown", (event) => {
	if (editor.hidden || event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.key === "Escape") cancelArea();
	if (["1", "2", "3"].includes(event.key)) selectShade(Number(event.key) - 1);
});
areaButton.addEventListener("click", () => selectTool(!filling));
editor.querySelector("#editor-clear")!.addEventListener("click", () => {
	drawing.shades.fill(0);
	drawAll();
});
sizeSelect.addEventListener("change", () => {
	const [width, height] = sizeSelect.value.split("×").map(Number);
	drawing = resizeDrawing(drawing, width, height);
	drawAll();
	sizeSelect.blur(); // or the spacebar would open it again
});
editor.querySelector("#editor-cancel")!.addEventListener("click", close);
editor.querySelector("#editor-done")!.addEventListener("click", () => {
	close();
	onDone(drawing);
});
