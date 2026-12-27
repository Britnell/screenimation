// The pixel editor: a pencil and three colours. The page needs components/PixelEditor.astro.
import { resizeDrawing, shadeColors, type Drawing } from "./drawing";

const editor = document.querySelector<HTMLElement>("#editor")!;
const canvas = editor.querySelector<HTMLCanvasElement>("canvas")!; // one canvas pixel per pixel of the drawing
const context = canvas.getContext("2d")!;
const swatches = [...editor.querySelectorAll<HTMLButtonElement>(".swatch")]; // in the order of the shades
const sizeSelect = editor.querySelector<HTMLSelectElement>("#editor-size")!;
const sizes = [...sizeSelect.options];

let drawing: Drawing = { id: "", name: "", width: 1, height: 1, shades: [0] };
let colors: string[] = [];
let shade = 0; // that the pencil draws with
let onDone: (drawing: Drawing) => void = () => {};
let stroke: { pointer: number; x: number; y: number } | null = null; // x and y are the last pixel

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

function close() {
	stroke = null;
	editor.hidden = true;
}

function drawAll() {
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
}

function paint(x: number, y: number) {
	if (x < 0 || y < 0 || x >= drawing.width || y >= drawing.height) return;
	const i = y * drawing.width + x;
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

canvas.addEventListener("pointerdown", (event) => {
	if (stroke || event.button !== 0) return;
	canvas.setPointerCapture(event.pointerId);
	stroke = { pointer: event.pointerId, ...pixelAt(event) };
	paint(stroke.x, stroke.y);
});
canvas.addEventListener("pointermove", (event) => {
	if (event.pointerId !== stroke?.pointer) return;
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
canvas.addEventListener("lostpointercapture", (event) => {
	if (event.pointerId === stroke?.pointer) stroke = null;
});

swatches.forEach((swatch, i) => swatch.addEventListener("click", () => selectShade(i)));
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
