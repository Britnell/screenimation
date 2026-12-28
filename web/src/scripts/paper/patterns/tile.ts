// Square tiles that each look at a part of the drawing. In every tile it slowly slides by in a straight line. Tiles are
// like windows, so nothing ever crosses their sides.
// There are only a few different tiles, repeated in a regular arrangement. Every start has another arrangement.
import paper from "paper";
import { palette, random } from "../../color";
import { background, drawing, hue, type Pattern } from "../canvas";
import type { Drawing } from "../drawing";
import { createSurface } from "../surface";

// Where a tile starts in the drawing, from 0 to 1 of its size, and which way it goes from there.
type Tile = { x: number; y: number; angle: number };
type Tiles = { pattern: "tile"; start: number; arrangement: number; tiles: Tile[] };

const tileSize = 100; // CSS pixels, about. Tiles exactly fill the width of the screen
const pixelsPerTile = 12; // of the drawing, along each side
const speed = 0.7; // pixels of the drawing per second, which is about 6 CSS pixels
const angleStep = 2.4; // between one tile and the next, in radians. This way they all go in clearly different directions

// Which of the different tiles goes where.
const mirrored = [0, 1, 2, 1];
const arrangements: { count: number; tileAt: (column: number, row: number) => number }[] = [
	{ count: 4, tileAt: (column, row) => (column % 2) + (row % 2) * 2 }, // blocks of two by two
	{ count: 3, tileAt: (column, row) => (column + row) % 3 }, // diagonal lines
	{ count: 9, tileAt: (column, row) => (column % 3) + (row % 3) * 3 }, // blocks of three by three
	{ count: 4, tileAt: (column, row) => (column + row) % 4 }, // diagonal lines, further apart
	{ count: 5, tileAt: (column, row) => (column + row * 2) % 5 }, // every row shifts by two, like a knight in chess
	{ count: 9, tileAt: (column, row) => mirrored[column % 4] + mirrored[row % 4] * 3 }, // the same to the left and right, and above and below
];
let lastArrangement = Math.floor(Math.random() * arrangements.length);

const surface = createSurface();
const wrap = (value: number, size: number) => ((value % size) + size) % size;

// Without the empty edges, apart from one row and column to keep shapes apart. Otherwise many tiles would be empty.
function trim(full: Drawing): Drawing {
	const { width, height, shades } = full;
	const counts = [0, 0, 0];
	for (const shade of shades) counts[shade]++;
	const empty = counts.indexOf(Math.max(...counts)); // the most common shade
	const filled = shades.map((shade, i) => (shade === empty ? -1 : i)).filter((i) => i >= 0);
	if (!filled.length) return full;
	const columns = filled.map((i) => i % width);
	const left = Math.min(...columns);
	const top = Math.floor(filled[0] / width);
	const newWidth = Math.min(Math.max(...columns) - left + 2, width);
	const newHeight = Math.min(Math.floor(filled[filled.length - 1] / width) - top + 2, height);
	const trimmed = Array.from({ length: newWidth * newHeight }, (_, i) => {
		const x = (left + (i % newWidth)) % width;
		const y = (top + Math.floor(i / newWidth)) % height;
		return shades[y * width + x];
	});
	return { ...full, width: newWidth, height: newHeight, shades: trimmed };
}

// The drawing in the current colours. It continues on its opposite edge, so a tile never sees its end.
const image = document.createElement("canvas");
let trimmed: { from: Drawing; drawing: Drawing } | null = null;
let painted: { drawing: Drawing; colors: string } | null = null;

function paint(current: Drawing) {
	const { darker, base, lightest } = palette(hue);
	const shadeColors = [darker, base, lightest];
	const colors = shadeColors.join();
	if (painted?.drawing === current && painted.colors === colors) return;
	painted = { drawing: current, colors };

	const { width, height, shades } = current;
	image.width = width + pixelsPerTile + 1;
	image.height = height + pixelsPerTile + 1;
	const context = image.getContext("2d")!;
	for (let y = 0; y < image.height; y++) {
		for (let x = 0; x < image.width; x++) {
			context.fillStyle = shadeColors[shades[(y % height) * width + (x % width)]];
			context.fillRect(x, y, 1, 1);
		}
	}
}

export const tile: Pattern<Tiles> = {
	name: "tile",
	items: surface.items,

	// Chosen once. After that every tile keeps going the same way.
	next(current, now) {
		if (current) return null;
		lastArrangement = (lastArrangement + 1) % arrangements.length;
		const firstAngle = random(0, 2 * Math.PI);
		const tiles = Array.from({ length: arrangements[lastArrangement].count }, (_, i) => ({
			x: Math.random(),
			y: Math.random(),
			angle: firstAngle + i * angleStep,
		}));
		return { pattern: "tile", start: now, arrangement: lastArrangement, tiles };
	},

	draw({ start, arrangement, tiles }, now, view) {
		background.fillColor = new paper.Color(palette(hue).base);
		const context = surface.begin(view);
		if (!drawing) return;
		if (trimmed?.from !== drawing) trimmed = { from: drawing, drawing: trim(drawing) };
		const { width, height } = trimmed.drawing;
		paint(trimmed.drawing);
		context.imageSmoothingEnabled = false; // sharp pixels

		const columns = Math.max(Math.round(view.width / tileSize), 1);
		const size = view.width / columns;
		const rows = Math.ceil(view.height / size);
		const firstTop = view.y + (view.height - rows * size) / 2; // cut off equally at the top and bottom
		const distance = ((now - start) / 1000) * speed; // in pixels of the drawing
		// Whole pixels of the screen, so there are no thin lines between tiles.
		const { a: ratio, e, f } = context.getTransform();
		context.setTransform(1, 0, 0, 1, 0, 0);

		for (let row = 0; row < rows; row++) {
			for (let column = 0; column < columns; column++) {
				const { x, y, angle } = tiles[arrangements[arrangement].tileAt(column, row)];
				const left = Math.round((view.x + column * size) * ratio + e);
				const right = Math.round((view.x + (column + 1) * size) * ratio + e);
				const top = Math.round((firstTop + row * size) * ratio + f);
				const bottom = Math.round((firstTop + (row + 1) * size) * ratio + f);
				context.drawImage(
					image,
					wrap(x * width + Math.cos(angle) * distance, width),
					wrap(y * height + Math.sin(angle) * distance, height),
					pixelsPerTile,
					pixelsPerTile,
					left,
					top,
					right - left,
					bottom - top,
				);
			}
		}
	},
};
