// Masonry that never stops changing: boxes of all sizes with thin walls between them, in a few shades of one colour.
// Again and again a random box splits in two, as a new one slides out of its edge, or a box grows over the one next to
// it. Now and then a wall shifts a little.
// It's a flat list of boxes, without rows or columns that belong together, so a change only affects the boxes around it.
// Every group of screens shows the same picture around its own middle. It's as wide as the widest group and as high as the
// highest, so smaller groups show less of it. Positions are parts of that area. If it changes, the boxes stretch along,
// and then split and merge until their sizes fit again.
import paper from "paper";
import { palette, random } from "../../color";
import { background, groups, hue, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Shade = "darker" | "base" | "lighter" | "lightest" | "accent";
type Axis = "x" | "y";
type Wall = { from: number; to: number; start: number; duration: number }; // position from 0 to 1, server time (ms)
type Range = [number, number];
type Box = {
	x: Range; // the ids of the walls on the left and right
	y: Range; // and of those at the top and bottom
	shade: Shade;
	closing?: { axis: Axis; wall: number }; // disappears when this wall arrives at the opposite one
};
type Bauhaus = {
	pattern: "bauhaus";
	walls: { [id: number]: Wall }; // boxes that touch each other share a wall
	boxes: Box[];
	nextId: number;
};

// All sizes are parts of the shortest side of the whole area.
const thickness = 0.017; // of the walls
const minSide = 0.075; // of a box. Boxes that can't be cut into two of these don't split
const maxArea = 0.13; // of a box, roughly
const averageArea = 0.032; // it splits and merges towards this
const maxRatio = 4; // between the sides of a box
const minStep = 0.035; // between walls that end on opposite sides of another one, unless they line up exactly

const lead = 600; // how long before anything moves it's chosen, so every screen has it in time (ms)
// How many changes happen at once: more on a larger area, wherever they end up. Not too many for the number of boxes.
const areaPerChange = 100_000; // in square CSS pixels, so about 3 on a phone
const boxesPerChange = 7; // at least
const pause = { min: 1000, max: 8000 }; // before the next one starts, divided by how many there are at once (ms)
const wallSpeed = 0.012; // per second, on average
const duration = { min: 9000, max: 24_000 }; // of any movement (ms)

const shiftChance = 0.12; // instead of a split or merge
const shift = { min: 0.02, max: 0.05, speed: 0.0025 }; // how far a wall can move, without a split or merge
const alignChance = 0.5; // for a split to line up with a wall next to it. Then boxes can merge across older walls

// How much of the picture each shade covers, roughly.
const shares: { [shade in Shade]: number } = { darker: 0.27, base: 0.3, lighter: 0.27, lightest: 0.1, accent: 0.06 };

const surface = createSurface();

// Of the whole picture, in CSS pixels. Updated with every frame, as it's used too often to work it out each time.
let area = { width: 1, height: 1 };
function updateArea() {
	area = {
		width: Math.max(...groups.map(({ bounds }) => bounds.width)),
		height: Math.max(...groups.map(({ bounds }) => bounds.height)),
	};
}

const axes = ["x", "y"] as const;
const across = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
const ease = (progress: number) => (1 - Math.cos(Math.min(Math.max(progress, 0), 1) * Math.PI)) / 2;
const positionAt = ({ from, to, start, duration }: Wall, now: number) =>
	from + (to - from) * ease((now - start) / duration);
const isDone = ({ start, duration }: Wall, now: number) => now >= start + duration;
const pickRandom = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];

// In random order, but those with a higher weight tend to come first.
const shuffled = <T>(list: T[], weight: (item: T) => number) =>
	list
		.map((item) => ({ item, rank: Math.random() ** (1 / weight(item)) }))
		.sort((a, b) => b.rank - a.rank)
		.map(({ item }) => item);

// ---- Choosing, only on the master. Sizes and positions are those after everything has arrived. ----

// How long the whole area is, compared to its shortest side.
function lengthOfArea(axis: Axis) {
	const { width, height } = area;
	return (axis === "x" ? width : height) / Math.min(width, height);
}

const rangeOf = ({ walls }: Bauhaus, box: Box, axis: Axis): Range => [walls[box[axis][0]].to, walls[box[axis][1]].to];
function sizeOf(scene: Bauhaus, box: Box, axis: Axis) {
	const [from, to] = rangeOf(scene, box, axis);
	return (to - from) * lengthOfArea(axis);
}
const areaOf = (scene: Bauhaus, box: Box) => sizeOf(scene, box, "x") * sizeOf(scene, box, "y");

const isResting = ({ walls }: Bauhaus, box: Box, now: number) =>
	[...box.x, ...box.y].every((id) => isDone(walls[id], now));

function isGoodShape(scene: Bauhaus, box: Box) {
	const sides = axes.map((axis) => sizeOf(scene, box, axis));
	return Math.min(...sides) >= minSide && Math.max(...sides) <= Math.min(...sides) * maxRatio;
}

const isOpposite = (a: Box, b: Box, axis: Axis) => a[axis][1] === b[axis][0] || a[axis][0] === b[axis][1];

// Whether no wall next to these boxes almost lines up with another one, which looks like a mistake.
const isNeat = (scene: Bauhaus, changed: Box[]) =>
	changed.every((box) =>
		axes.every((axis) => {
			const [from, to] = rangeOf(scene, box, across(axis));
			return scene.boxes.every((other) => {
				if (other.closing || !isOpposite(box, other, axis)) return true;
				const [otherFrom, otherTo] = rangeOf(scene, other, across(axis));
				const shared = (Math.min(to, otherTo) - Math.max(from, otherFrom)) * lengthOfArea(across(axis));
				return shared < 1e-6 || shared >= minStep;
			});
		}),
	);

// All boxes that have to change if this side of a box moves: those behind the wall, those next to them, and so on.
function boxesAlong(scene: Bauhaus, box: Box, axis: Axis, side: 0 | 1, now: number) {
	const id = box[axis][side];
	// Everywhere the box is until it has arrived.
	const reach = (item: Box): Range => {
		const [from, to] = item[across(axis)].map((wall) => scene.walls[wall]);
		return [
			isDone(from, now) ? from.to : Math.min(from.from, from.to),
			isDone(to, now) ? to.to : Math.max(to.from, to.to),
		];
	};
	const candidates = scene.boxes.filter((item) => item[axis].includes(id));
	const found = new Set([box]);
	for (const item of found) {
		const [from, to] = reach(item);
		for (const other of candidates) {
			if (other[axis].indexOf(id) === item[axis].indexOf(id)) continue; // on the same side of the wall
			const [otherFrom, otherTo] = reach(other);
			if (Math.min(to, otherTo) - Math.max(from, otherFrom) > 1e-6) found.add(other);
		}
	}
	return [...found];
}

function addWall(scene: Bauhaus, axis: Axis, from: number, to: number, speed: number, now: number) {
	const time = ((Math.abs(to - from) * lengthOfArea(axis)) / speed) * 1000;
	const id = scene.nextId++;
	scene.walls[id] = {
		from,
		to,
		start: Math.round(now + lead),
		duration: Math.round(Math.min(Math.max(time, duration.min), duration.max)),
	};
	return id;
}

// One that few boxes around it have, and that covers less than its share.
function chooseShade(scene: Bauhaus, box: Box): Shade {
	const others = scene.boxes.filter((other) => other !== box && !other.closing);
	const total = lengthOfArea("x") * lengthOfArea("y");
	const costs = (Object.keys(shares) as Shade[]).map((shade) => {
		const same = others.filter((other) => other.shade === shade);
		const covered = same.reduce((sum, other) => sum + areaOf(scene, other), areaOf(scene, box)) / total;
		const touching = same.filter((other) =>
			axes.some((axis) => isOpposite(box, other, axis) && touches(other, axis)),
		);
		return { shade, cost: covered / shares[shade] + touching.length + Math.random() * 0.8 };
	});
	function touches(other: Box, axis: Axis) {
		const [from, to] = rangeOf(scene, box, across(axis));
		const [otherFrom, otherTo] = rangeOf(scene, other, across(axis));
		return Math.min(to, otherTo) - Math.max(from, otherFrom) > 1e-6;
	}
	return costs.reduce((best, option) => (option.cost < best.cost ? option : best)).shade;
}

// The steps below return whether it was possible.

// A new box slides out of one edge, and the old one makes way.
function split(scene: Bauhaus, box: Box, now: number) {
	const [width, height] = axes.map((axis) => sizeOf(scene, box, axis));
	for (let i = 0; i < 6; i++) {
		// Mostly across the longest side.
		const axis: Axis = Math.random() < width ** 2 / (width ** 2 + height ** 2) ? "x" : "y";
		const [from, to] = rangeOf(scene, box, axis);
		const margin = minSide / lengthOfArea(axis);
		if (to - from < margin * 2) continue;
		let position = random(from + margin, to - margin);
		if (Math.random() < alignChance) {
			const nearby = scene.boxes
				.filter((other) => !other.closing && isOpposite(box, other, across(axis)))
				.flatMap((other) => rangeOf(scene, other, axis))
				.filter((wall) => wall >= from + margin && wall <= to - margin);
			if (nearby.length) position = pickRandom(nearby);
		}

		// The new box is the smallest of the two.
		const side = position - from < to - position ? 0 : 1;
		const before = box[axis];
		const id = addWall(scene, axis, side ? to : from, position, wallSpeed, now);
		const added: Box = { ...box, [axis]: side ? [id, before[1]] : [before[0], id] };
		box[axis] = side ? [before[0], id] : [id, before[1]];
		scene.boxes.push(added);
		if ([box, added].every((item) => isGoodShape(scene, item)) && isNeat(scene, [box, added])) {
			added.shade = chooseShade(scene, added);
			return true;
		}
		scene.boxes.pop();
		box[axis] = before;
		delete scene.walls[id];
	}
	return false;
}

// One of two boxes grows until the other one is gone. They need to have a whole side in common.
function merge(scene: Bauhaus, box: Box, now: number) {
	const largest = maxArea * random(0.4, 1); // so really large ones are rare
	for (const [axis, side] of shuffled(sides, () => 1)) {
		const along = boxesAlong(scene, box, axis, side, now);
		if (along.length !== 2 || !along.every((item) => isResting(scene, item, now))) continue;
		const areas = along.map((item) => areaOf(scene, item));
		if (areas[0] + areas[1] > largest) continue;
		const length = sizeOf(scene, along[0], axis) + sizeOf(scene, along[1], axis);
		if (length > sizeOf(scene, box, across(axis)) * maxRatio) continue;

		// Mostly the largest one grows.
		const [growing, closing] = Math.random() < areas[0] / (areas[0] + areas[1]) ? along : [along[1], along[0]];
		const growingSide = growing[axis][0] === closing[axis][1] ? 0 : 1;
		const { to: position } = scene.walls[growing[axis][growingSide]];
		const { to: target } = scene.walls[closing[axis][growingSide]];
		const id = addWall(scene, axis, position, target, wallSpeed, now);
		growing[axis][growingSide] = id;
		closing[axis][1 - growingSide] = id;
		closing.closing = { axis, wall: id };
		return true;
	}
	return false;
}

const sides: [Axis, 0 | 1][] = [
	["x", 0],
	["x", 1],
	["y", 0],
	["y", 1],
];

// Moves a wall a little. The fewer boxes it affects, the more likely it is.
function shiftWall(scene: Bauhaus, now: number) {
	for (let i = 0; i < 20; i++) {
		const box = pickRandom(scene.boxes);
		const [axis, side] = pickRandom(sides);
		const old = box[axis][side];
		const along = boxesAlong(scene, box, axis, side, now);
		if (along.length === 1 || Math.random() > 2 / along.length) continue; // the edge of the picture stays
		if (!along.every((item) => isResting(scene, item, now))) continue;
		const { to: position } = scene.walls[old];
		const distance = (random(shift.min, shift.max) * pickRandom([-1, 1])) / lengthOfArea(axis);
		const id = addWall(scene, axis, position, position + distance, shift.speed, now);
		const replace = (from: number, to: number) => {
			for (const item of along) item[axis] = item[axis].map((wall) => (wall === from ? to : wall)) as Range;
		};
		replace(old, id);
		if (along.every((item) => isGoodShape(scene, item)) && isNeat(scene, along)) return true;
		replace(id, old);
		delete scene.walls[id];
	}
	return false;
}

function takeStep(scene: Bauhaus, now: number) {
	if (Math.random() < shiftChance && shiftWall(scene, now)) return true;
	const average = (lengthOfArea("x") * lengthOfArea("y")) / scene.boxes.length;
	const splitChance = 0.5 + (1 - averageArea / average) * 2;
	const prefersSplit = Math.random() < splitChance;
	// Larger boxes have a bit more chance, and those that are too large come first.
	const options = shuffled(
		scene.boxes.filter((box) => isResting(scene, box, now)),
		(box) => Math.sqrt(areaOf(scene, box)) * (areaOf(scene, box) > maxArea ? 20 : 1),
	);
	const doSplit = () => options.some((box) => split(scene, box, now));
	const doMerge = () => options.some((box) => merge(scene, box, now));
	if (options.length && areaOf(scene, options[0]) > maxArea && split(scene, options[0], now)) return true;
	return prefersSplit ? doSplit() || doMerge() : doMerge() || doSplit();
}

// Removes boxes that have closed and walls that are no longer used, and joins walls that line up exactly, as boxes on
// both sides may touch later. Looks exactly the same before and after.
function tidy(scene: Bauhaus, now: number) {
	for (const box of scene.boxes) {
		if (!box.closing || !isDone(scene.walls[box.closing.wall], now)) continue;
		const { axis, wall } = box.closing;
		const side = box[axis][0] === wall ? 1 : 0;
		const grown = scene.boxes.find((other) => other !== box && other[axis][side] === wall)!;
		grown[axis][side] = box[axis][side];
	}
	scene.boxes = scene.boxes.filter(({ closing }) => !closing || !isDone(scene.walls[closing.wall], now));
	for (const axis of axes) {
		const joined = new Map<number, number>(); // the first wall at every position
		const join = (id: number) => {
			const wall = scene.walls[id];
			if (!isDone(wall, now)) return id;
			if (!joined.has(wall.to)) joined.set(wall.to, id);
			return joined.get(wall.to)!;
		};
		for (const box of scene.boxes) box[axis] = box[axis].map(join) as Range;
	}
	const used = new Set(scene.boxes.flatMap(({ x, y }) => [...x, ...y]));
	for (const id of Object.keys(scene.walls).map(Number)) if (!used.has(id)) delete scene.walls[id];
}

let nextStep = 0; // in server time (ms)

function advance(current: Bauhaus, now: number): Bauhaus | null {
	if (now < nextStep) return null;
	const { width, height } = area;
	const atOnce = Math.max(1, Math.min((width * height) / areaPerChange, current.boxes.length / boxesPerChange));
	const moving = Object.values(current.walls).filter((wall) => !isDone(wall, now)).length;
	if (moving >= Math.round(atOnce)) return null;
	nextStep = now + random(pause.min, pause.max) / atOnce;
	const scene: Bauhaus = JSON.parse(JSON.stringify(current));
	tidy(scene, now);
	return takeStep(scene, now) ? scene : null;
}

// Starts with one box and runs through many changes at once, so it's already full.
function start(now: number): Bauhaus {
	const edge = (position: number): Wall => ({ from: position, to: position, start: 0, duration: 1 });
	const scene: Bauhaus = {
		pattern: "bauhaus",
		walls: { 0: edge(0), 1: edge(1), 2: edge(0), 3: edge(1) },
		boxes: [{ x: [0, 1], y: [2, 3], shade: "base" }],
		nextId: 4,
	};
	const steps = Math.round(((lengthOfArea("x") * lengthOfArea("y")) / averageArea) * 3);
	const stepTime = lead + duration.max;
	for (let i = steps; i > 0; i--) {
		tidy(scene, now - i * stepTime);
		takeStep(scene, now - i * stepTime);
	}
	tidy(scene, now);
	nextStep = 0;
	return scene;
}

export const bauhaus: Pattern<Bauhaus> = {
	name: "bauhaus",
	items: surface.items,
	grouped: true,

	next(current, now) {
		updateArea();
		return current ? advance(current, now) : start(now);
	},

	draw(scene, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.darkest); // the walls
		const context = surface.begin(view);
		updateArea();
		const { width, height } = area;
		const halfWall = (thickness * Math.min(width, height)) / 2;
		for (const { x, y, shade } of scene.boxes) {
			const [left, right] = x.map((id) => (positionAt(scene.walls[id], now) - 0.5) * width);
			const [top, bottom] = y.map((id) => (positionAt(scene.walls[id], now) - 0.5) * height);
			if (right < view.x || left > view.x + view.width || bottom < view.y || top > view.y + view.height) continue;
			// A box that has just started to open is still hidden by the walls around it.
			const boxWidth = right - left - halfWall * 2;
			const boxHeight = bottom - top - halfWall * 2;
			if (boxWidth <= 0 || boxHeight <= 0) continue;
			context.fillStyle = colors[shade];
			context.fillRect(left + halfWall, top + halfWall, boxWidth, boxHeight);
		}
	},
};
