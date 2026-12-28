// A city of square columns seen from above, which fills the screen. They slowly rise and sink in rings, pyramids,
// stairs and symmetrical skylines, that keep travelling and turn into each other. Columns rest for a moment at
// whole heights, so their edges line up into larger shapes.
// Sometimes the ground tilts until every face has the same size. Then it's the old illusion of stacked cubes, where
// you can't tell which corners point towards you and which away.
// Here and there a small accent opens on the top of a column and closes again.
// Every screen shows its own city around its own middle.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, type Pattern } from "../canvas";
import { createSurface } from "../surface";

// All heights are in cubes: 1 is as high as a column is wide.
type Shape = keyof typeof shapes;
type Look = {
	shape: Shape;
	height: number; // from the lowest to the highest column
	length: number; // from one top to the next, in columns
	direction: number; // 1 travels outwards or down, -1 inwards or up
	seed: number; // for the skyline
	slope: number; // how much lower each next row towards the viewer is
	size: number; // of a cube's edge, in CSS pixels
};
type Blocks = {
	pattern: "blocks";
	from: Look;
	to: Look;
	start: number; // of the change, in server time (ms)
	duration: number; // ms
};

const period = 16_000; // for a wave to travel its own length (ms)
const change = { min: 14_000, max: 20_000 }; // how long one look takes to turn into the next (ms)
const pause = { min: 12_000, max: 22_000 }; // between changes (ms). Also gives every screen time to receive the next
const cubeSize = { min: 50, max: 72 }; // CSS pixels
const slope = { min: 0.25, max: 0.45 }; // enough to always see some of the front of every column
const illusionChance = 0.35;
const rest = 0.75; // how strongly columns hold on to whole heights, from 0 to below 1
const overlap = 0.7; // CSS pixels
const sparkle = { chance: 0.06, period: 14_000, size: 0.8 }; // accents: per column in every period (ms), part of the top

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const pick = <T>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];

// Always the same number from 0 to 1 for the same input. Every screen gets the same without sending it.
function hash(a: number, b: number, c: number) {
	let value = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
	value = Math.imul(value ^ (value >>> 13), 1103515245);
	return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

// Up and down in straight lines, from 0 to 1 and back for every 1 that goes in.
function zigzag(value: number) {
	const part = value - Math.floor(value);
	return part < 0.5 ? part * 2 : 2 - part * 2;
}
const swing = (value: number) => (1 - Math.cos(value * 2 * Math.PI)) / 2; // the same, but round

// From 0 to 1 for every column. The middle one is 0, 0. x goes down to the right, and y down to the left.
// The time is in periods, and goes backwards for the other direction.
const shapes = {
	rings: (x: number, y: number, time: number, { length }: Look) => swing(Math.hypot(x, y) / length - time),
	pyramids: (x: number, y: number, time: number, { length }: Look) =>
		zigzag(Math.max(Math.abs(x), Math.abs(y)) / length - time),
	// Diagonal, so on the screen they run straight up or across.
	ridges: (x: number, y: number, time: number, { length }: Look) => zigzag(Math.abs(x - y) / 2 / length - time),
	stairs: (x: number, y: number, time: number, { length }: Look) => zigzag(x / length - time),
	valley: (x: number, y: number, time: number, { length }: Look) =>
		(swing(x / length - time) + swing(y / length - time)) / 2,
	// Mirrored left and right as well as front to back.
	skyline: (x: number, y: number, time: number, { seed }: Look) => {
		const near = Math.min(Math.abs(x), Math.abs(y));
		const far = Math.max(Math.abs(x), Math.abs(y));
		return swing(hash(near, far, seed) + time);
	},
	// Every third column rises by one cube, then the next third, then the rest, and then they sink in the same order.
	// With the illusion, every step turns some of the cubes inside out.
	cubes: (x: number, y: number, time: number) => {
		const turn = (((x - y) % 3) + 3) % 3;
		return clamp((zigzag(time * 0.6 - turn / 6) - 0.5) * 3 + 0.5);
	},
};

function randomLook(previous?: Look): Look {
	const isIllusion = Math.random() < illusionChance && previous?.slope !== 1;
	const names = (Object.keys(shapes) as Shape[]).filter((name) => name !== previous?.shape && name !== "cubes");
	return {
		shape: isIllusion && Math.random() < 0.6 ? "cubes" : pick(names),
		height: isIllusion ? 1 : Math.round(random(2, 4)),
		length: Math.round(random(5, 9)),
		direction: Math.random() < 0.5 ? -1 : 1,
		seed: Math.floor(Math.random() * 1000),
		slope: isIllusion ? 1 : random(slope.min, slope.max),
		size: random(cubeSize.min, cubeSize.max),
	};
}

// Rests at whole numbers, and moves faster in between. Keeps everything in the same order.
const restAtWhole = (value: number) => value - (rest * Math.sin(value * 2 * Math.PI)) / (2 * Math.PI);

function heightAt(look: Look, x: number, y: number, now: number) {
	const height = shapes[look.shape](x, y, (now / period) * look.direction, look) * look.height;
	return restAtWhole(height) - look.height / 2; // around 0, so the whole city stays in the middle
}

export const blocks: Pattern<Blocks> = {
	name: "blocks",
	items: surface.items,

	next(current, now) {
		if (current && now < current.start + current.duration) return null;
		const from = current ? current.to : randomLook();
		return {
			pattern: "blocks",
			from,
			to: randomLook(from),
			start: now + random(pause.min, pause.max),
			duration: random(change.min, change.max),
		};
	},

	draw({ from, to, start, duration }, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const progress = ease((now - start) / duration);
		const size = mix(from.size, to.size, progress);
		const tilt = mix(from.slope, to.slope, progress);
		const highest = mix(from.height, to.height, progress) / 2;
		const halfWidth = (size * Math.sqrt(3)) / 2; // of a top on the screen
		const halfHeight = size / 2;
		const middleX = view.x + view.width / 2;
		const middleY = view.y + view.height / 2;

		// Columns behind each other are x + y rows from the middle, and x - y columns from it, on the screen.
		// Every row is this much lower on the screen, before adding the heights.
		const rowStep = halfHeight + tilt * size;
		const margin = highest * size + halfHeight;
		const lastRow = Math.ceil((view.height / 2 + margin) / rowStep);
		const lastColumn = Math.ceil(view.width / 2 / halfWidth) + 1;

		const heightOf = (row: number, column: number) => {
			const x = (row + column) / 2;
			const y = (row - column) / 2;
			const height = progress < 1 ? heightAt(from, x, y, now) : 0;
			return progress > 0 ? mix(height, heightAt(to, x, y, now), progress) : height;
		};
		// Where the middle of a top is on the screen. The next row is worked out first, as faces end there.
		const topsOf = (row: number) => {
			const tops: number[] = [];
			for (let column = -lastColumn - 1; column <= lastColumn + 1; column++)
				tops.push((row + column) % 2 ? 0 : middleY + row * rowStep - heightOf(row, column) * size);
			return tops;
		};

		// From back to front. Columns in the same row never overlap, so each colour is a single path.
		let tops = topsOf(-lastRow);
		for (let row = -lastRow; row <= lastRow; row++) {
			const nextTops = topsOf(row + 1);
			const left = new Path2D();
			const right = new Path2D();
			const top = new Path2D();
			const accent = new Path2D();
			for (let i = 1; i < tops.length - 1; i++) {
				const column = i - lastColumn - 1;
				if ((row + column) % 2) continue;
				const x = middleX + column * halfWidth;
				const y = tops[i];
				// Down to the top of the column in front of it. If that one is higher, it hides the face.
				const leftDepth = nextTops[i - 1] - halfHeight - y;
				const rightDepth = nextTops[i + 1] - halfHeight - y;
				// Everything reaches a little under what's drawn after it, or hairlines would show in between.
				if (leftDepth > 0) {
					left.moveTo(x - halfWidth - overlap, y - overlap);
					left.lineTo(x + overlap, y + halfHeight - overlap);
					left.lineTo(x + overlap, y + halfHeight + leftDepth + overlap);
					left.lineTo(x - halfWidth - overlap, y + leftDepth + overlap);
				}
				if (rightDepth > 0) {
					right.moveTo(x + halfWidth, y - overlap);
					right.lineTo(x, y + halfHeight - overlap);
					right.lineTo(x, y + halfHeight + rightDepth + overlap);
					right.lineTo(x + halfWidth, y + rightDepth + overlap);
				}
				addDiamond(top, x, y, halfWidth, halfHeight + overlap);
				const open = sparkleAt((row + column) / 2, (row - column) / 2, now) * sparkle.size;
				if (open > 0) addDiamond(accent, x, y, halfWidth * open, halfHeight * open);
			}
			for (const [path, color] of [
				[left, colors.darker],
				[right, colors.base],
				[top, colors.lightest],
			] as const) {
				context.fillStyle = color;
				context.fill(path);
			}
			context.fillStyle = colors.accent;
			context.fill(accent);
			tops = nextTops;
		}
	},
};

function addDiamond(path: Path2D, x: number, y: number, halfWidth: number, halfHeight: number) {
	path.moveTo(x - halfWidth, y);
	path.lineTo(x, y - halfHeight);
	path.lineTo(x + halfWidth, y);
	path.lineTo(x, y + halfHeight);
	path.closePath();
}

// How far the accent on a column is open, from 0 to 1. Each has its own time to open, and most stay closed.
function sparkleAt(x: number, y: number, now: number) {
	const time = now / sparkle.period + hash(x, y, 0);
	const turn = Math.floor(time);
	return hash(x, y, turn) < sparkle.chance ? swing(time - turn) : 0;
}
