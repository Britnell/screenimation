// Wave function collapse: makes a larger picture that looks like a small drawing.
import wfc from "wavefunctioncollapse";
import type { Drawing } from "./drawing";

export type Column = {
	shades: number[]; // of each cell, from top to bottom
	decidedAt?: number[]; // when each cell got its final colour, from 0 to 1. Only in a new picture
};

const patchSize = 3; // how much of the drawing it looks at at once, in pixels. Larger copies bigger shapes, but is slower
const overlap = patchSize - 1; // how many columns new ones have to fit onto
const symmetry = 8; // 1 only uses the drawing as it is, 8 also rotates and mirrors it
// Checking which cells are decided is the slowest part, so on large grids it only happens after every few steps.
const maxChecks = 200; // roughly

function createModel({ width, height, shades }: Drawing, columns: number, rows: number) {
	// Red, green and blue stand for the three shades, so a mix of two never looks like the third.
	const data = new Uint8ClampedArray(shades.length * 4);
	shades.forEach((shade, i) => {
		data[i * 4 + shade] = 255;
		data[i * 4 + 3] = 255;
	});
	return new wfc.OverlappingModel(data, width, height, patchSize, columns, rows, true, false, symmetry);
}

// Only for a finished picture.
function readColumns(model: ReturnType<typeof createModel>, columns: number, rows: number): Column[] {
	const pixels = model.graphics();
	const shadeAt = (x: number, y: number) =>
		[0, 1, 2].findIndex((shade) => pixels[(y * columns + x) * 4 + shade] === 255);
	return Array.from({ length: columns }, (_, x) => ({
		shades: Array.from({ length: rows }, (_, y) => shadeAt(x, y)),
	}));
}

// Returns null if it got stuck, which is normal now and then. Then just try again.
export function collapse(drawing: Drawing, columns: number, rows: number): Column[] | null {
	const model = createModel(drawing, columns, rows);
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
	return readColumns(model, columns, rows).map(({ shades }, x) => ({
		shades,
		decidedAt: shades.map((_, y) => decidedAt[y * columns + x] / steps),
	}));
}

// Makes more columns for the right side of a picture, a little at a time so the animation keeps running.
export function createExtender(drawing: Drawing, added: number, rows: number) {
	const columns = overlap + added;
	const model = createModel(drawing, columns, rows);
	model.initialize();

	return {
		// The new columns will fit onto the last ones of the picture. With an empty picture they can be anything.
		start(picture: Column[]) {
			model.clear();
			const known = picture.slice(-overlap);
			if (known.length === overlap) {
				// Rule out every patch on the left edge that doesn't match. The rest follows from that.
				for (let y = 0; y <= rows - patchSize; y++) {
					model.patterns.forEach((patch, id) => {
						const fits = patch.every((color, i) => {
							const x = i % patchSize;
							const shade = model.colors[color].indexOf(255);
							return x >= overlap || known[x].shades[y + Math.floor(i / patchSize)] === shade;
						});
						if (!fits) model.ban(y * columns, id);
					});
				}
				model.propagate();
			}
		},

		// Works for about this long (ms). Returns the new columns once they're done, or "stuck".
		work(duration: number): Column[] | "stuck" | null {
			const end = performance.now() + duration;
			do {
				if (!model.iterate(1)) return "stuck";
				if (model.isGenerationComplete()) return readColumns(model, columns, rows).slice(overlap);
			} while (performance.now() < end);
			return null;
		},
	};
}
