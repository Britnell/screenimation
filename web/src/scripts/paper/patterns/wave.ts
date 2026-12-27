// A big pixel picture in the style of a small drawing. It fills in the order in which the
// algorithm decides on the pixels. Then it starts again with a new one.
// Only the master runs the algorithm. Its rounding can differ between browsers, so the result is shared, not a seed.
import paper from "paper";
import { collapse, type Picture } from "../collapse";
import { background, layout, type Pattern } from "../canvas";

type Wave = Picture & {
	pattern: "wave";
	start: number; // in server time (ms)
	cellSize: number;
};

const drawingFile = "px1.png"; // in public/wfc
const pixelSize = 40; // of the drawing's pixels on the screen, in CSS pixels. Smaller is more detailed, but much slower
const fillDuration = 8000; // until the last pixel appears (ms)
const popDuration = 300; // how long each pixel takes to grow (ms)
const holdDuration = 3000; // how long the finished picture stays (ms)
const lead = 300; // so every screen has the picture before it starts (ms)

// An image the size of the screen, to draw on with the normal canvas functions.
const raster = new paper.Raster(new paper.Size(1, 1));

let drawing: ImageData | null = null;
async function loadDrawing() {
	const image = new Image();
	image.src = `/wfc/${drawingFile}`;
	await image.decode();
	const canvas = document.createElement("canvas");
	canvas.width = image.naturalWidth;
	canvas.height = image.naturalHeight;
	const context = canvas.getContext("2d")!;
	context.fillStyle = "white"; // for the transparent parts
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.drawImage(image, 0, 0);
	const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
	// Drawing apps can save one colour as several that look the same. To the algorithm those are all different, and
	// then it can only copy the drawing. So round them.
	pixels.data.forEach((value, i) => (pixels.data[i] = Math.round(value / 17) * 17));
	drawing = pixels;
}
loadDrawing().catch((error) => console.warn("wave: can't load the drawing", error));

export const wave: Pattern<Wave> = {
	name: "wave",
	items: raster,

	next(current, now) {
		if (!drawing) return null;
		if (current && now < current.start + fillDuration + popDuration + holdDuration) return null;
		const { width, height } = layout.bounds;
		// If it gets stuck, it tries again on the next frame.
		const picture = collapse(drawing, Math.ceil(width / pixelSize), Math.ceil(height / pixelSize));
		return picture && { pattern: "wave", ...picture, start: now + lead, cellSize: pixelSize };
	},

	draw({ columns, colors, cells, decidedAt, steps, start, cellSize }, now, view) {
		background.fillColor = new paper.Color("black");

		// Sharp on screens with a high pixel density too.
		const { pixelRatio } = paper.view;
		const width = Math.round(view.width * pixelRatio);
		const height = Math.round(view.height * pixelRatio);
		if (raster.width !== width || raster.height !== height) raster.size = new paper.Size(width, height);
		raster.matrix = new paper.Matrix(
			1 / pixelRatio, 0, 0, 1 / pixelRatio, view.x + view.width / 2, view.y + view.height / 2,
		);
		const context = raster.context;
		context.clearRect(0, 0, width, height);

		cells.forEach((color, i) => {
			const appears = start + (decidedAt[i] / steps) * fillDuration;
			const progress = Math.min((now - appears) / popDuration, 1);
			if (progress <= 0) return;
			const size = 1 - (1 - progress) ** 3; // fast at first, then slows down
			const x = (i % columns) + 0.5;
			const y = Math.floor(i / columns) + 0.5;
			// Whole screen pixels, so there are no thin lines between them.
			const toScreen = (cell: number, origin: number) => Math.round((cell * cellSize - origin) * pixelRatio);
			const left = toScreen(x - size / 2, view.x);
			const right = toScreen(x + size / 2, view.x);
			const top = toScreen(y - size / 2, view.y);
			const bottom = toScreen(y + size / 2, view.y);
			if (right <= 0 || left >= width || bottom <= 0 || top >= height) return;
			context.fillStyle = colors[color];
			context.fillRect(left, top, right - left, bottom - top);
		});
	},
};
