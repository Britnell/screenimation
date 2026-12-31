// What every screen shows while their scales are adjusted: squares of the same size on the shared canvas, so they
// should look equally large on every phone. The lines also continue from one screen to the next.
import type { Box } from "./canvas";
import { createSurface } from "./surface";

const gridStep = 100; // in pixels of the shared canvas
const lineWidth = 2;

// A function, because canvas.ts has to set up Paper.js before anything can be created.
export function createGrid() {
	const { items, begin } = createSurface();
	items.visible = false;
	const draw = (view: Box) => {
		const context = begin(view);
		context.fillStyle = "#fff";
		const right = view.x + view.width;
		const bottom = view.y + view.height;
		for (let x = Math.floor(view.x / gridStep) * gridStep; x <= right + lineWidth; x += gridStep) {
			context.fillRect(x - lineWidth / 2, view.y, lineWidth, view.height);
		}
		for (let y = Math.floor(view.y / gridStep) * gridStep; y <= bottom + lineWidth; y += gridStep) {
			context.fillRect(view.x, y - lineWidth / 2, view.width, lineWidth);
		}
	};
	return { items, draw };
}
