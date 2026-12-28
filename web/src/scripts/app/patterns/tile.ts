// Square tiles that each look at a part of the drawing, and slowly wander over it. They never stop, slowly change
// direction and bounce off its edges. Tiles are like windows, so nothing ever crosses their sides.
// There are only a few different tiles, repeated in a regular arrangement. Every start has another arrangement.
import paper from "paper";
import { palette, random } from "../../color";
import { background, drawing, hue, tileSize, type Pattern } from "../canvas";
import { shadeColors, type Drawing } from "../drawing";
import { createSurface } from "../surface";

// Where a tile is in the drawing at the start of a leg, which way it goes and how quickly that turns (radians per second).
// The position is in tiles, and ignores the edges of the drawing. Only when drawing it, it's folded back to within them.
type Tile = { x: number; y: number; angle: number; turn: number };
type Leg = { start: number; tiles: Tile[] }; // the start is in server time (ms)
type Tiles = {
	pattern: "tile";
	arrangement: number;
	portion: number; // how much of the drawing each tile shows, as a part of its shortest side
	legs: Leg[]; // the current leg and the next one
};

// Less shows only a few pixels of a small drawing, and more makes all tiles look the same.
const minPortion = 1 / 3;
const maxPortion = 1 / 2;
const speed = 0.06; // tiles per second
const maxTurn = 0.05; // radians per second, to either side
const legDuration = { min: 9000, max: 18_000 }; // until the turn changes (ms)

// Which of the different tiles goes where.
const mirrored = [0, 1, 2, 1];
const arrangements: { count: number; tileAt: (column: number, row: number) => number }[] = [
	{ count: 4, tileAt: (column, row) => (column % 2) + (row % 2) * 2 }, // blocks of two by two
	{ count: 3, tileAt: (column, row) => (column + row) % 3 }, // diagonal lines
	{ count: 9, tileAt: (column, row) => (column % 3) + (row % 3) * 3 }, // blocks of three by three
	{ count: 4, tileAt: (column, row) => (column + row) % 4 }, // diagonal lines, further apart
	{ count: 9, tileAt: (column, row) => mirrored[column % 4] + mirrored[row % 4] * 3 }, // the same to the left and right, and above and below
];
const repeat = 12; // tiles, after which every arrangement starts over
let lastArrangement = Math.floor(Math.random() * arrangements.length);

const surface = createSurface();
const wrap = (value: number, size: number) => ((value % size) + size) % size;

// Back and forth between 0 and the end, like something that bounces off both.
function bounce(value: number, end: number) {
	const wrapped = wrap(value, 2 * end);
	return wrapped > end ? 2 * end - wrapped : wrapped;
}

// Where a tile is after this many seconds: along an arc, always at the same speed.
function moveAlong({ x, y, angle, turn }: Tile, seconds: number): Tile {
	const newAngle = angle + turn * seconds;
	// The straight line from the start to the end of the arc.
	const half = (turn * seconds) / 2;
	const distance = speed * seconds * (half ? Math.sin(half) / half : 1);
	return {
		x: x + Math.cos(angle + half) * distance,
		y: y + Math.sin(angle + half) * distance,
		angle: newAngle,
		turn,
	};
}

// Without the empty edges, apart from one row and column to keep shapes apart. Otherwise many tiles would be empty.
function trim(full: Drawing): Drawing {
	const { width, height, shades } = full;
	const counts = [0, 0, 0, 0, 0];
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

// The trimmed drawing in the current colours, repeated if it's too small to move around in.
const image = document.createElement("canvas");
let trimmed: { from: Drawing; drawing: Drawing } | null = null;
let painted: { drawing: Drawing; colors: string } | null = null;

function paint(current: Drawing, minSize: number) {
	const colors = shadeColors(hue);
	const key = colors.join();
	if (painted?.drawing === current && painted.colors === key) return;
	painted = { drawing: current, colors: key };

	const { width, height, shades } = current;
	image.width = width * Math.ceil(minSize / width);
	image.height = height * Math.ceil(minSize / height);
	const context = image.getContext("2d")!;
	for (let y = 0; y < image.height; y++) {
		for (let x = 0; x < image.width; x++) {
			context.fillStyle = colors[shades[(y % height) * width + (x % width)]];
			context.fillRect(x, y, 1, 1);
		}
	}
}

export const tile: Pattern<Tiles> = {
	name: "tile",
	items: surface.items,

	next(current, now) {
		if (!current) {
			lastArrangement = (lastArrangement + 1) % arrangements.length;
			const tiles = Array.from({ length: arrangements[lastArrangement].count }, () => ({
				x: random(0, 1000),
				y: random(0, 1000),
				angle: random(0, 2 * Math.PI),
				turn: random(-maxTurn, maxTurn),
			}));
			return {
				pattern: "tile",
				arrangement: lastArrangement,
				portion: random(minPortion, maxPortion),
				legs: [{ start: now, tiles }],
			};
		}
		const last = current.legs[current.legs.length - 1];
		if (now < last.start) return null;
		// Continues smoothly from where the last leg is by then.
		const start = now + random(legDuration.min, legDuration.max);
		const tiles = last.tiles.map((tile) => ({
			...moveAlong(tile, (start - last.start) / 1000),
			turn: random(-maxTurn, maxTurn),
		}));
		return { ...current, legs: [last, { start, tiles }] };
	},

	draw({ arrangement, portion, legs }, now, view) {
		background.fillColor = new paper.Color(palette(hue).base);
		const context = surface.begin(view);
		if (!drawing) return;
		if (trimmed?.from !== drawing) trimmed = { from: drawing, drawing: trim(drawing) };
		// Everything is relative to the drawing, so a larger tile shows the same part of it, only larger.
		const shortest = Math.min(drawing.width, drawing.height);
		const pixels = shortest * portion; // of the drawing, along each side of a tile
		paint(trimmed.drawing, shortest);
		context.imageSmoothingEnabled = false; // sharp pixels

		// One tile is always in the middle of the screen, so they all grow from there.
		const middleX = view.x + view.width / 2;
		const middleY = view.y + view.height / 2;
		const columns = Math.ceil((view.width / tileSize - 1) / 2); // on each side of the middle one
		const rows = Math.ceil((view.height / tileSize - 1) / 2);
		const leg = legs.filter(({ start }) => start <= now).pop() ?? legs[0];
		const corners = leg.tiles.map((tile) => {
			const { x, y } = moveAlong(tile, (now - leg.start) / 1000);
			return { x: bounce(x * pixels, image.width - pixels), y: bounce(y * pixels, image.height - pixels) };
		});
		// Whole pixels of the screen, so there are no thin lines between tiles.
		const { a: ratio, e, f } = context.getTransform();
		context.setTransform(1, 0, 0, 1, 0, 0);

		for (let row = -rows; row <= rows; row++) {
			for (let column = -columns; column <= columns; column++) {
				const { x, y } = corners[arrangements[arrangement].tileAt(wrap(column, repeat), wrap(row, repeat))];
				const left = Math.round((middleX + (column - 0.5) * tileSize) * ratio + e);
				const right = Math.round((middleX + (column + 0.5) * tileSize) * ratio + e);
				const top = Math.round((middleY + (row - 0.5) * tileSize) * ratio + f);
				const bottom = Math.round((middleY + (row + 0.5) * tileSize) * ratio + f);
				context.drawImage(image, x, y, pixels, pixels, left, top, right - left, bottom - top);
			}
		}
	},
};
