// An endless pixel picture in the style of a small drawing. First it fills the left end of all screens, in the
// order in which the algorithm decides on the pixels, while more columns are added until it reaches the right end.
// Then it slowly scrolls to the left, from one screen to the next, with new columns coming in on the right.
// Only the left-right position of the screens counts. Each one shows the picture from its own top edge, so it only has
// to be as high as the tallest screen.
// Only the master runs the algorithm. Its rounding can differ between browsers, so the result is shared, not a seed.
import paper from "paper";
import { collapse, createExtender, type Column } from "../collapse";
import { background, drawing, hue, layout, pixelSize, type Pattern } from "../canvas";
import { shadeColors, type Drawing } from "../drawing";

type Wavefunction = {
	pattern: "wavefunction";
	start: number; // in server time (ms)
	cellSize: number;
	// The part of the picture that is still needed, plus some columns that aren't in sight yet.
	columns: Column[];
	firstColumn: number; // how many have already been dropped on the left
	error?: string[]; // lines to show instead, if it couldn't make a picture. Then there are no columns
};

const fillDuration = 8000; // until the last pixel appears (ms)
const popDuration = 300; // how long each pixel takes to grow (ms)
const scrollSpeed = 45; // in CSS pixels per second
const lead = 300; // so every screen has the picture before it starts (ms)

const chunk = 8; // how many columns are added at once, and the fewest to keep ready out of sight
const workPerFrame = 4; // how long the master works on new columns in each frame (ms)
const margin = 1000; // new columns have to arrive this long before they come into sight (ms)
const maxFill = 1500; // how long it tries to make the first picture. The server replaces a master after 3 s (ms)
const maxTries = 30; // then the new columns no longer have to fit

// How far the picture has moved to the left since the start, in CSS pixels.
const scrolled = (start: number, now: number) =>
	(Math.max(now - start - fillDuration - popDuration, 0) / 1000) * scrollSpeed;

// Only on the master: the new columns it's working on.
let extender: (ReturnType<typeof createExtender> & { drawing: Drawing; rows: number }) | null = null;
let job: { wavefunction: Wavefunction; kept: number; tries: number } | null = null; // kept is how many columns it continues from

// Also only on the master: how long it has been trying to make the first picture (ms).
let trying: { drawing: Drawing; pixelSize: number; spent: number } | null = null;

// Returns the picture with more columns, or null if it has enough or isn't done yet.
function extend(wavefunction: Wavefunction, drawing: Drawing, now: number): Wavefunction | null {
	const { start, cellSize, columns, firstColumn } = wavefunction;
	const inSight = Math.ceil((scrolled(start, now + margin) + layout.bounds.width) / cellSize) - firstColumn;
	if (columns.length - inSight >= chunk) return null;

	const rows = columns[0].shades.length;
	if (extender?.drawing !== drawing || extender.rows !== rows) {
		extender = { ...createExtender(drawing, chunk, rows), drawing, rows };
		job = null;
	}
	if (job?.wavefunction !== wavefunction) {
		job = { wavefunction, kept: columns.length, tries: 0 };
		extender.start(columns);
	}

	const added = extender.work(workPerFrame);
	if (!added) return null;
	if (added === "stuck") {
		job.tries++;
		// Some edges can't be continued at all, so every few tries also replace a column that isn't in sight yet.
		if (job.tries % 3 === 0 && job.kept > inSight) job.kept--;
		extender.start(job.tries < maxTries ? columns.slice(0, job.kept) : []);
		return null;
	}
	// A little extra on the left, for screens whose clock is slightly behind.
	const dropped = Math.max(Math.floor(scrolled(start, now) / cellSize) - firstColumn - 1, 0);
	return {
		...wavefunction,
		columns: [...columns.slice(dropped, job.kept), ...added],
		firstColumn: firstColumn + dropped,
	};
}

// An image the size of the screen, to draw on with the normal canvas functions.
const raster = new paper.Raster(new paper.Size(1, 1));

export const wavefunction: Pattern<Wavefunction> = {
	name: "wavefunction",
	items: raster,

	next(current, now) {
		if (!drawing) return null;
		if (current?.error) return null; // until someone starts it again, or changes the drawing or pixel size
		// The widest and the tallest can be different screens.
		const width = Math.max(...layout.screens.map((screen) => screen.width));
		const height = Math.max(...layout.screens.map((screen) => screen.height));
		// It only grows to the right, so it starts again if a taller screen joins.
		if (current && current.columns[0].shades.length * current.cellSize >= height) {
			return extend(current, drawing, now);
		}
		// If it gets stuck, it tries again on the next frame. Noisy drawings can take far too long, so it gives up.
		if (trying?.drawing !== drawing || trying.pixelSize !== pixelSize) trying = { drawing, pixelSize, spent: 0 };
		const started = performance.now();
		const deadline = started + maxFill - trying.spent;
		const columns = collapse(
			drawing,
			Math.ceil(width / pixelSize) + chunk,
			Math.ceil(height / pixelSize),
			deadline,
		);
		trying.spent += performance.now() - started;
		if (!columns && trying.spent < maxFill) return null;
		trying = null;
		const scene: Wavefunction = {
			pattern: "wavefunction",
			start: now + lead,
			cellSize: pixelSize,
			columns: columns ?? [],
			firstColumn: 0,
		};
		if (!columns) {
			scene.error = [
				`"${drawing.name}" is too complex`,
				"It has too many different details.",
				"Try removing stray pixels,",
				"or make the pixels larger.",
			];
		}
		return scene;
	},

	draw({ start, cellSize, columns, firstColumn, error }, now, view) {
		background.fillColor = new paper.Color("black");

		// Sharp on screens with a high pixel density or another scale too.
		const pixelRatio = paper.view.pixelRatio * paper.view.zoom;
		const width = Math.round(view.width * pixelRatio);
		const height = Math.round(view.height * pixelRatio);
		if (raster.width !== width || raster.height !== height) raster.size = new paper.Size(width, height);
		raster.matrix = new paper.Matrix(
			1 / pixelRatio,
			0,
			0,
			1 / pixelRatio,
			view.x + view.width / 2,
			view.y + view.height / 2,
		);
		const context = raster.context;
		const colors = shadeColors(hue);
		context.clearRect(0, 0, width, height);

		if (error) {
			const fontSize = Math.min(width / 18, 32 * pixelRatio);
			context.textAlign = "center";
			context.textBaseline = "middle";
			error.forEach((line, i) => {
				context.font = `${i === 0 ? "bold " : ""}${fontSize}px sans-serif`;
				context.fillStyle = i === 0 ? "white" : "#aaa";
				context.fillText(
					line,
					width / 2,
					height / 2 + (i - (error.length - 1) / 2) * fontSize * 1.5,
					width * 0.9,
				);
			});
			return;
		}

		// Whole screen pixels, so there are no thin lines between the cells.
		const toScreen = (cell: number) => Math.round(cell * cellSize * pixelRatio);
		const scroll = Math.round((scrolled(start, now) + view.x) * pixelRatio);

		columns.forEach(({ shades, decidedAt }, i) => {
			const x = firstColumn + i;
			if (toScreen(x) - scroll >= width || toScreen(x + 1) - scroll <= 0) return; // out of sight
			shades.forEach((shade, y) => {
				let size = 1;
				if (decidedAt) {
					const appears = start + decidedAt[y] * fillDuration;
					const progress = Math.min((now - appears) / popDuration, 1);
					if (progress <= 0) return;
					size = 1 - (1 - progress) ** 3; // fast at first, then slows down
				}
				const left = toScreen(x + 0.5 - size / 2) - scroll;
				const right = toScreen(x + 0.5 + size / 2) - scroll;
				const top = toScreen(y + 0.5 - size / 2);
				const bottom = toScreen(y + 0.5 + size / 2);
				if (top >= height) return; // on a smaller screen
				context.fillStyle = colors[shade];
				context.fillRect(left, top, right - left, bottom - top);
			});
		});
	},
};
