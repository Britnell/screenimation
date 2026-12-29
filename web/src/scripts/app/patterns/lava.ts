// Lava that moves like a slow fire. There's no flat surface: it's a crowd of flames of different
// sizes that rise as they heat up and sink as they cool down. Loose blobs also rise out of it,
// sometimes detach, and sink back. Everything that gets close flows together without hard edges.
import paper from "paper";
import { random, shadeOf, toCss } from "../../color";
import { background, hue, layout, type Pattern } from "../canvas";

// A loose circle that rises and sinks once. Sizes are CSS pixels, and x is in the same coordinates
// as the screens. Heights are from the lava level, which is the centre point.
type Blob = {
	x: number; // halfway through its time at the top
	drift: number; // sideways, in pixels per second. Negative is to the left
	radius: number;
	height: number; // of its middle, at the top
	phase: number; // so blobs don't wobble in step
	start: number; // in server time (ms)
	rise: number; // time to reach the top (ms)
	float: number; // time to stay there (ms)
	sink: number; // time to get back down (ms)
};
type Lava = {
	pattern: "lava";
	blobs: Blob[];
	next: number; // time for another blob, in server time (ms)
};

// How strongly close shapes flow together. Higher is stickier and rounder, with longer necks.
const blend = 40;
const flameGap = 100; // between the middles of neighbouring flames
const swing = 230; // how far flames rise and sink from the lava level
// Deep enough that a blob is always hidden in the lava when it appears and disappears.
const depthOf = (radius: number) => swing + radius + 4 * blend;

// A random number from 0 to 1 that's always the same for the same input, on every screen.
function fixedRandom(a: number, b: number) {
	let hash = Math.imul(a, 374761393) + Math.imul(b, 668265263);
	hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
	hash = Math.imul(hash ^ (hash >>> 16), 1911520717);
	return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32;
}

// Moves smoothly from one random heat to the next, from 0 (cold) to 1 (hot). Each id has its own.
function heatOf(id: number, seconds: number) {
	const step = seconds / (4 + 4 * fixedRandom(id, -1)) + fixedRandom(id, -2);
	const from = Math.floor(step);
	const mix = (1 - Math.cos((step - from) * Math.PI)) / 2;
	return fixedRandom(id, from) * (1 - mix) + fixedRandom(id, from + 1) * mix;
}

// The middle of the top of a flame, relative to the lava level, and its size.
function flameAt(index: number, seconds: number) {
	// Areas of about 4 flames heat up together, and each flame also has its own heat.
	const area = index / 4;
	const first = Math.floor(area);
	const areaHeat = (id: number) => heatOf(100_000 + id, seconds);
	const shared = areaHeat(first) * (1 - area + first) + areaHeat(first + 1) * (area - first);
	const mixed = 0.4 * shared + 0.6 * heatOf(index, seconds);
	// Mixing makes everything lukewarm, so push it back towards cold and hot.
	const heat = mixed * mixed * (3 - 2 * mixed);
	// Wanders sideways, much slower than it rises and sinks.
	const turn = seconds / (20 + 15 * fixedRandom(index, -5)) + fixedRandom(index, -6);
	return {
		x: (index + 0.6 * fixedRandom(index, -3)) * flameGap + 40 * Math.sin(turn * Math.PI * 2),
		height: (heat * 2 - 1) * swing - 120, // lower, because joining raises everything a bit
		// Heat also makes it grow.
		radius: (30 + 35 * fixedRandom(index, -4)) * (0.8 + 0.5 * heat),
	};
}

const lavaPath = new paper.CompoundPath({ fillRule: "evenodd" });

function nextBlob(now: number): Blob {
	const screen = layout.screens[Math.floor(Math.random() * layout.screens.length)];
	const radius = random(35, 80);
	// Low enough that most of them touch the flames again.
	const room = (layout.center.y - layout.bounds.y) * 0.6;
	const height = random(40, Math.min(Math.max(room, 100), 210));
	const distance = depthOf(radius) + height;
	return {
		x: screen.x + random(0, screen.width),
		// Always slower than it rises and sinks.
		drift: random(8, 18) * (Math.random() < 0.5 ? -1 : 1),
		radius,
		height,
		phase: random(0, Math.PI * 2),
		start: now + 500,
		rise: (distance / random(40, 65)) * 1000,
		float: random(2000, 6000),
		sink: (distance / random(35, 55)) * 1000,
	};
}

const blobEnd = ({ start, rise, float, sink }: Blob) => start + rise + float + sink;

// Height of its middle above the lava level.
function heightAt({ radius, height, start, rise, float, sink }: Blob, now: number) {
	const time = now - start;
	const progress = time < rise + float ? time / rise : (rise + float + sink - time) / sink;
	const clamped = Math.min(Math.max(progress, 0), 1);
	const eased = (1 - Math.cos(clamped * Math.PI)) / 2;
	// Still drifts up and down a little while floating.
	const floated = Math.min(Math.max((time - rise) / float, 0), 1);
	const drift = 20 * Math.sin(floated * Math.PI) ** 2;
	const depth = depthOf(radius);
	return eased * (depth + height) - depth + drift;
}

// Like Math.max(value, 0), but without a corner.
const softPositive = (value: number) => (value + Math.sqrt(value * value + 900)) / 2;

// Smooth closed outlines around everywhere the distance is negative (marching squares): checks
// a grid of points, finds where the edge crosses the grid lines, and connects those crossings.
// The curve's direction at each crossing also comes from the distance, so it follows the real edge.
const cell = 12;
function outline(
	view: { x: number; y: number; width: number; height: number },
	distance: (x: number, y: number) => number,
) {
	// Three extra cells on each side, so the closing edges are out of sight. The grid starts at a
	// multiple of the cell size, so neighbouring screens use the same points.
	const left = (Math.floor(view.x / cell) - 3) * cell;
	const top = (Math.floor(view.y / cell) - 3) * cell;
	const columns = Math.ceil(view.width / cell) + 8;
	const rows = Math.ceil(view.height / cell) + 8;
	const values = new Float32Array(columns * rows);
	for (let row = 0; row < rows; row++) {
		for (let column = 0; column < columns; column++) {
			// The border is always outside, so every outline is closed.
			const border = !row || !column || row === rows - 1 || column === columns - 1;
			values[row * columns + column] = border ? cell : distance(left + column * cell, top + row * cell);
		}
	}

	// A grid line is twice the index of its first point, plus 1 if it goes down instead of right.
	// Each link goes from one crossed line to the next one along the edge.
	const links = new Map<number, number>();
	for (let row = 0; row < rows - 1; row++) {
		for (let column = 0; column < columns - 1; column++) {
			const i = row * columns + column;
			const inside = [values[i] < 0, values[i + 1] < 0, values[i + columns + 1] < 0, values[i + columns] < 0];
			if (inside.every((value) => value === inside[0])) continue;
			// Going round the cell: from where the shape ends to where it starts again.
			const lines = [i * 2, (i + 1) * 2 + 1, (i + columns) * 2, i * 2 + 1];
			for (let side = 0; side < 4; side++) {
				if (!inside[side] || inside[(side + 1) % 4]) continue;
				let end = (side + 1) % 4;
				while (!inside[(end + 1) % 4]) end = (end + 1) % 4;
				links.set(lines[side], lines[end]);
			}
		}
	}

	// Where the edge crosses a grid line, and its direction there.
	const crossing = (line: number) => {
		const i = line >> 1;
		const down = line & 1;
		// Guess from the distances at both ends.
		const along = (values[i] / (values[i] - values[i + (down ? columns : 1)])) * cell;
		const x = left + (i % columns) * cell + (down ? 0 : along);
		const y = top + Math.floor(i / columns) * cell + (down ? along : 0);
		// How the distance changes around the guess points straight away from the edge.
		const here = distance(x, y);
		const slopeX = distance(x + 1, y) - here;
		const slopeY = distance(x, y + 1) - here;
		const steepness = Math.max(Math.hypot(slopeX, slopeY), 0.1);
		// Correct the guess, but never so far that the closing edges come into sight.
		const move = Math.min(Math.max(here / steepness, -cell), cell) / steepness;
		return {
			point: new paper.Point(x - slopeX * move, y - slopeY * move),
			direction: new paper.Point(-slopeY / steepness, slopeX / steepness),
		};
	};
	const paths: paper.Path[] = [];
	for (const first of links.keys()) {
		const points: ReturnType<typeof crossing>[] = [];
		let line: number | undefined = first;
		while (line !== undefined && links.has(line)) {
			points.push(crossing(line));
			const following: number = links.get(line)!;
			links.delete(line);
			line = following;
		}
		// Handles of a third of the way to the neighbours give an even curve.
		const segments = points.map(({ point, direction }, i) => {
			const before = points.at(i - 1)!.point.getDistance(point);
			const after = points[(i + 1) % points.length].point.getDistance(point);
			return new paper.Segment(point, direction.multiply(-before / 3), direction.multiply(after / 3));
		});
		const path = new paper.Path({ segments, closed: true, insert: false });
		paths.push(path);
	}
	return paths;
}

export const lava: Pattern<Lava> = {
	name: "lava",
	items: lavaPath,

	// Add a blob every few seconds, more often with more screens. They all sink within a minute,
	// so there's no need for a maximum.
	next(current, now) {
		if (current && now < current.next) return null;
		const blobs = current?.blobs.filter((blob) => now < blobEnd(blob)) ?? [];
		return {
			pattern: "lava",
			blobs: [...blobs, nextBlob(now)],
			next: now + random(5000, 10000) / layout.screens.length,
		};
	},

	draw({ blobs }, now, view) {
		const { bounds, center } = layout;
		const seconds = now / 1000;
		const level = center.y - bounds.y;
		background.fillColor = new paper.Color(toCss(shadeOf(hue, 0)));

		// Too far to the side to be visible or pull on anything visible.
		const isNear = ({ x, radius }: { x: number; radius: number }) => {
			const reach = radius + 6 * blend;
			return x > view.x - reach && x < view.x + view.width + reach;
		};
		const flames = [];
		const last = Math.ceil((view.x + view.width) / flameGap) + 5;
		for (let index = Math.floor(view.x / flameGap) - 5; index <= last; index++) {
			const { x, height, radius } = flameAt(index, seconds);
			flames.push({ x, y: level - height, radius });
		}
		const nearFlames = flames.filter(isNear);
		const circles = blobs
			.map((blob) => ({
				x: blob.x - bounds.x + (blob.drift * (now - blob.start - blob.rise - blob.float / 2)) / 1000,
				y: level - heightAt(blob, now),
				radius: blob.radius,
				// Wider and flatter, then narrower and taller.
				wobble: 1 + 0.07 * Math.sin(seconds * 1.7 + blob.phase),
			}))
			.filter(isNear);

		// Distance to the edge of all shapes together, negative inside. Adding them up like this
		// is smooth everywhere, unlike taking the closest one, which has a corner between shapes.
		const paths = outline(view, (x, y) => {
			// Below the lowest flames it's always filled.
			let sum = Math.exp((y - level - swing) / blend);
			for (const flame of nearFlames) {
				const across = x - flame.x;
				const down = y - flame.y;
				// Round at the top, and slowly wider below, so there are no holes.
				const above = softPositive(-down);
				const width = flame.radius + 0.25 * softPositive(down);
				sum += Math.exp((width - Math.sqrt(across * across + above * above)) / blend);
			}
			for (const circle of circles) {
				const across = (x - circle.x) / circle.wobble;
				const down = (y - circle.y) * circle.wobble;
				sum += Math.exp((circle.radius - Math.sqrt(across * across + down * down)) / blend);
			}
			return -blend * Math.log(sum);
		});
		lavaPath.removeChildren();
		lavaPath.addChildren(paths);
		lavaPath.fillColor = new paper.Color(toCss(shadeOf(hue, 1)));
	},
};
