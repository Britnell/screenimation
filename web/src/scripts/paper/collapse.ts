// Wave function collapse: makes a larger picture that looks like a small drawing.
import wfc from "wavefunctioncollapse";
import type { Drawing } from "./drawing";

export type Picture = {
	columns: number;
	cells: number[]; // the shade of each cell, row by row
	decidedAt: number[]; // the step in which each cell got its final colour
	steps: number;
};

const patchSize = 3; // how much of the drawing it looks at at once, in pixels. Larger copies bigger shapes, but is slower
const symmetry = 8; // 1 only uses the drawing as it is, 8 also rotates and mirrors it
// Checking which cells are decided is the slowest part, so on large grids it only happens after every few steps.
const maxChecks = 200; // roughly

// Returns null if it got stuck, which is normal now and then. Then just try again.
export function collapse(drawing: Drawing, columns: number, rows: number): Picture | null {
	const { width, height, shades } = drawing;
	// Red, green and blue stand for the three shades, so a mix of two never looks like the third.
	const data = new Uint8ClampedArray(shades.length * 4);
	shades.forEach((shade, i) => {
		data[i * 4 + shade] = 255;
		data[i * 4 + 3] = 255;
	});
	const model = new wfc.OverlappingModel(data, width, height, patchSize, columns, rows, true, false, symmetry);

	// Undecided cells are a mix of all colours they can still get, so a cell is decided once it stops changing.
	const decidedAt: number[] = new Array(columns * rows).fill(0);
	let pixels: Uint32Array = new Uint32Array(columns * rows);
	let steps = 0;
	const stepsPerCheck = Math.ceil((columns * rows) / maxChecks);
	while (!model.isGenerationComplete()) {
		if (!model.iterate(stepsPerCheck)) return null;
		const next = new Uint32Array(model.graphics().buffer); // one number for each RGBA colour
		next.forEach((pixel, i) => {
			if (pixel !== pixels[i]) decidedAt[i] = steps;
		});
		pixels = next;
		steps += stepsPerCheck;
	}

	const result = model.graphics();
	const cells = Array.from(pixels, (_, i) => [0, 1, 2].findIndex((shade) => result[i * 4 + shade] === 255));
	return { columns, cells, decidedAt, steps };
}
