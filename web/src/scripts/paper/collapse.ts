// Wave function collapse: makes a larger picture that looks like a small drawing.
import wfc from "wavefunctioncollapse";

export type Picture = {
	columns: number;
	colors: string[]; // the CSS colours of the drawing
	cells: number[]; // the index of each cell's colour, row by row
	decidedAt: number[]; // the step in which each cell got its final colour
	steps: number;
};

const patchSize = 3; // how much of the drawing it looks at at once, in pixels. Larger copies bigger shapes, but is slower
const symmetry = 8; // 1 only uses the drawing as it is, 8 also rotates and mirrors it
// Checking which cells are decided is the slowest part, so on large grids it only happens after every few steps.
const maxChecks = 200; // roughly

// Returns null if it got stuck, which is normal now and then. Then just try again.
export function collapse(drawing: ImageData, columns: number, rows: number): Picture | null {
	const { data, width, height } = drawing;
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

	const unique = [...new Set(pixels)];
	const colors = unique.map((pixel) => {
		const [red, green, blue, alpha] = new Uint8Array(Uint32Array.of(pixel).buffer);
		return `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
	});
	return { columns, colors, cells: Array.from(pixels, (pixel) => unique.indexOf(pixel)), decidedAt, steps };
}
