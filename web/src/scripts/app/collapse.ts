// Wave function collapse: makes a larger picture that looks like a small drawing.
import wfc from "wavefunctioncollapse";
import type { Drawing } from "./drawing";

export type Column = {
	shades: number[]; // of each cell, from top to bottom
	decidedAt?: number[]; // when each cell got its final colour, from 0 to 1. Only in a new picture
};

const patchSize = 3; // how much of the drawing it looks at at once, in pixels. Larger copies bigger shapes, but is slower
const overlap = patchSize - 1; // how many columns new ones have to fit onto
const symmetry: number = 2; // 1 only uses the drawing as it is, 2 also mirrors it, 8 also rotates it
const periodicInput = true; // whether the drawing continues on its opposite edge, like a tile. Without it, patches at its edges are dead ends
const ground = true; // whether the bottom of the drawing only appears at the bottom of the picture
// Checking which cells are decided is the slowest part, so on large grids it only happens after every few steps.
const maxChecks = 200; // roughly

// The colour that stands for each shade. All channels are fully on or off, so a mix never looks like another shade.
const codes = [
	[255, 0, 0],
	[0, 255, 0],
	[0, 0, 255],
	[255, 255, 0],
	[0, 255, 255],
];
const shadeOfCode = (red: number, green: number, blue: number) =>
	codes.findIndex((code) => code[0] === red && code[1] === green && code[2] === blue);

function createModel({ width, height, shades }: Drawing, columns: number, rows: number) {
	const data = new Uint8ClampedArray(shades.length * 4);
	shades.forEach((shade, i) => {
		data.set([...codes[shade], 255], i * 4);
	});
	return new wfc.OverlappingModel(data, width, height, patchSize, columns, rows, periodicInput, false, symmetry);
}

// Starts a new picture. Rules out every patch that fits returns false for, and everything that follows from that.
function restart(
	model: ReturnType<typeof createModel>,
	drawing: Drawing,
	columns: number,
	rows: number,
	fits: (patch: number[], x: number, y: number) => boolean = () => true, // the patch is in shades, row by row
) {
	const { width, height, shades } = drawing;
	const patches = model.patterns.map((patch) =>
		patch.map((color) => {
			const [red, green, blue] = model.colors[color];
			return shadeOfCode(red, green, blue);
		}),
	);

	// The drawing has a ground if its bottom row looks different from its top row.
	const hasGround = ground && shades.slice(0, width).some((shade, x) => shade !== shades[(height - 1) * width + x]);
	const atBottom = new Set<string>(); // the patches at the bottom of the drawing
	const above = new Set<string>(); // everywhere else
	const acrossEdge = new Set<string>(); // and with the ground above the sky, if the drawing continues there
	const edge = periodicInput ? 0 : patchSize - 1;
	for (let y = 0; y < height - edge; y++) {
		for (let x = 0; x < width - edge; x++) {
			const patch = Array.from({ length: patchSize ** 2 }, (_, i) => {
				const row = (y + Math.floor(i / patchSize)) % height;
				return shades[row * width + ((x + (i % patchSize)) % width)];
			});
			const bottom = height - patchSize;
			const places = y < bottom ? above : y === bottom ? atBottom : acrossEdge;
			places.add(patch.join());
			if (symmetry > 1) {
				const mirrored = patch.map((_, i) => patch[i - (i % patchSize) + patchSize - 1 - (i % patchSize)]);
				places.add(mirrored.join());
			}
		}
	}

	model.clear();
	const lastRow = rows - patchSize;
	patches.forEach((patch, id) => {
		const key = patch.join();
		const fitsBottom = !hasGround || atBottom.has(key);
		const fitsAbove = !hasGround || above.has(key) || !(atBottom.has(key) || acrossEdge.has(key));
		for (let y = 0; y <= lastRow; y++) {
			for (let x = 0; x <= columns - patchSize; x++) {
				const allowed = (y === lastRow ? fitsBottom : fitsAbove) && fits(patch, x, y);
				if (!allowed) model.ban(y * columns + x, id);
			}
		}
	});
	model.propagate();
}

// Only for a finished picture.
function readColumns(model: ReturnType<typeof createModel>, columns: number, rows: number): Column[] {
	const pixels = model.graphics();
	const shadeAt = (x: number, y: number) => {
		const i = (y * columns + x) * 4;
		return shadeOfCode(pixels[i], pixels[i + 1], pixels[i + 2]);
	};
	return Array.from({ length: columns }, (_, x) => ({
		shades: Array.from({ length: rows }, (_, y) => shadeAt(x, y)),
	}));
}

// Returns null if it got stuck, which is normal now and then. Then just try again.
// Also gives up at the deadline (in performance.now() time), as drawings with many different patches are slow.
export function collapse(drawing: Drawing, columns: number, rows: number, deadline: number): Column[] | null {
	const model = createModel(drawing, columns, rows);
	model.initialize();
	restart(model, drawing, columns, rows);
	// Undecided cells are a mix of all colours they can still get, so a cell is decided once it stops changing.
	const decidedAt: number[] = new Array(columns * rows).fill(0);
	let pixels: Uint32Array = new Uint32Array(columns * rows);
	let steps = 0;
	const stepsPerCheck = Math.ceil((columns * rows) / maxChecks);
	while (!model.isGenerationComplete()) {
		if (performance.now() > deadline || !model.iterate(stepsPerCheck)) return null;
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
			const known = picture.slice(-overlap);
			restart(
				model,
				drawing,
				columns,
				rows,
				(patch, x, y) =>
					x > 0 ||
					known.length < overlap ||
					patch.every((shade, i) => {
						const column = i % patchSize;
						return column >= overlap || known[column].shades[y + Math.floor(i / patchSize)] === shade;
					}),
			);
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
