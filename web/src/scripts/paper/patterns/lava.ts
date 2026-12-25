// A lava lamp: a fluid level across all screens. Blobs warm up, rise out of it, float for a bit,
// then cool down and sink back. Everything that gets close flows together without hard edges.
import paper from "paper";
import { random, shadeOf } from "../../color";
import { background, hue, layout, type Pattern } from "../canvas";

// A circle that rises and sinks once. Sizes are CSS pixels, and x is in the same coordinates as
// the screens. The height is from the fluid level, so blobs move along with it.
type Blob = {
	x: number;
	radius: number;
	height: number; // of its middle, at the top. Low ones never detach, and only make a bulge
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

// How far apart shapes start to flow together. Higher is stickier, with longer necks.
const blend = 70;
// The surface is these waves added together. They never line up the same way twice, so it looks
// random. The first is so long that it raises and lowers the whole level.
const waves = [
	{ amplitude: 35, wavelength: 6000, period: 19 },
	{ amplitude: 16, wavelength: 700, period: -13 }, // negative moves the other way
	{ amplitude: 9, wavelength: 310, period: 8.3 },
];
const swing = waves.reduce((sum, { amplitude }) => sum + amplitude, 0);
// Deep enough that a blob doesn't affect the surface, so it can appear and disappear unseen.
const depthOf = (radius: number) => swing + radius + blend;

const lavaPath = new paper.CompoundPath({ fillRule: "evenodd" });

function nextBlob(now: number): Blob {
	const screen = layout.screens[Math.floor(Math.random() * layout.screens.length)];
	const radius = random(24, 65);
	// Most of the way to the top of the screens, but not too far, so blobs aren't away for long.
	const room = (layout.center.y - layout.bounds.y) * 0.85;
	const height = random(10, Math.min(Math.max(room, 150), 600));
	const distance = depthOf(radius) + height;
	return {
		x: screen.x + random(0, screen.width),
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

// Height of its middle above the fluid level.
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

// Joins two distances to an edge into one, rounding off the corner where the shapes meet.
function join(a: number, b: number) {
	const overlap = Math.max(blend - Math.abs(a - b), 0);
	return Math.min(a, b) - (overlap * overlap) / (4 * blend);
}

// Smooth closed outlines around everywhere the distance is negative (marching squares): checks
// a grid of points, finds where the edge crosses the grid lines, and connects those crossings.
const cell = 12;
function outline(view: { x: number; y: number; width: number; height: number }, distance: (x: number, y: number) => number) {
	// Two extra cells on each side, so the closing edges are out of sight. The grid starts at a
	// multiple of the cell size, so neighbouring screens use the same points.
	const left = (Math.floor(view.x / cell) - 2) * cell;
	const top = (Math.floor(view.y / cell) - 2) * cell;
	const columns = Math.ceil(view.width / cell) + 6;
	const rows = Math.ceil(view.height / cell) + 6;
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

	const crossing = (line: number) => {
		const i = line >> 1;
		const down = line & 1;
		const x = left + (i % columns) * cell;
		const y = top + Math.floor(i / columns) * cell;
		const at = (along: number) => new paper.Point(x + (down ? 0 : along * cell), y + (down ? along * cell : 0));
		// Guess from the distances at both ends, then correct it once with the distance at that
		// point. Without this, small circles look like polygons.
		const slope = values[i + (down ? columns : 1)] - values[i];
		const guess = -values[i] / slope;
		const { x: guessX, y: guessY } = at(guess);
		return at(Math.min(Math.max(guess - distance(guessX, guessY) / slope, 0), 1));
	};
	const paths: paper.Path[] = [];
	for (const first of links.keys()) {
		const points: paper.Point[] = [];
		let line: number | undefined = first;
		while (line !== undefined && links.has(line)) {
			// Points almost on top of each other would make a corner.
			const point = crossing(line);
			const isClose = (other?: paper.Point) => other && other.getDistance(point) < cell / 2;
			if (!isClose(points[0]) && !isClose(points.at(-1))) points.push(point);
			const following: number = links.get(line)!;
			links.delete(line);
			line = following;
		}
		const path = new paper.Path({ segments: points, closed: true, insert: false });
		path.smooth({ type: "catmull-rom" });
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
			next: now + random(2500, 7000) / layout.screens.length,
		};
	},

	draw({ blobs }, now, view) {
		const { bounds, center } = layout;
		const seconds = now / 1000;
		const level = center.y - bounds.y;
		background.fillColor = new paper.Color(shadeOf(hue, 0));

		const circles = blobs
			.map((blob) => {
				const wobble = 1 + 0.07 * Math.sin(seconds * 1.7 + blob.phase);
				return {
					x: blob.x - bounds.x + 12 * Math.sin(seconds * 0.5 + blob.phase),
					y: level - heightAt(blob, now),
					radius: blob.radius,
					wobble, // wider and flatter, then narrower and taller
				};
			})
			// Skip the ones that are too far to the side to be visible or pull on anything visible.
			.filter(({ x, radius }) => {
				const reach = radius + 2 * blend;
				return x > view.x - reach && x < view.x + view.width + reach;
			});

		const paths = outline(view, (x, y) => {
			let surface = level;
			for (const { amplitude, wavelength, period } of waves) {
				surface += amplitude * Math.sin((x / wavelength + seconds / period) * Math.PI * 2);
			}
			let distance = surface - y;
			for (const circle of circles) {
				const across = (x - circle.x) / circle.wobble;
				const down = (y - circle.y) * circle.wobble;
				distance = join(distance, Math.sqrt(across * across + down * down) - circle.radius);
			}
			return distance;
		});
		lavaPath.removeChildren();
		lavaPath.addChildren(paths);
		lavaPath.fillColor = new paper.Color(shadeOf(hue, 1));
	},
};
