// Paper marbling: blobs slowly grow on water and push the older ink aside, and soft pulls stretch and stir it.
// One big picture over all screens of a group. Every group shows the same one around its own middle.
// The maths is from "Mathematical Marbling" (Lu, Jaffer and others), see https://people.csail.mit.edu/jaffer/Marbling/
// There's no simulation. Each drop is an outline, and every later drop moves its points with one formula, and so
// does every pull. So the picture follows from the list of those and the time, and is the same on every screen.
import paper from "paper";
import { palette, random } from "../../color";
import { background, groups, hue, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
// Positions are from the middle of the group, in CSS pixels, and times are server time (ms).
type Move = Point & {
	id: number; // counts up, in the order they're applied
	start: number;
	duration: number;
	// Moves that were still going when it started. They carry it along with the ink around it, or that ink would
	// whip around it. Its position is from before those. Empty once they're finished.
	carriedBy: number[];
};
// The shape is the outline of a blob, as waves around a circle: the first goes round once, the second twice and so on.
// Each has the size of its cosine (x) and sine (y). They add up to the logarithm of the distance from the middle to the
// edge.
type Drop = Move & {
	radius: number; // the shape is relative to this
	shape: Point[];
	color: keyof ReturnType<typeof palette>;
	fade?: number; // when it starts to dissolve, to make room for new ones
};
// Drags the ink in one direction: the most in the middle, and less and less around it.
type Pull = Move & {
	reach: number; // how far from the middle it's down to about a third
	by: Point; // how far it moves the middle
};
type Marbling = {
	pattern: "marbling";
	start: number; // different for every new picture
	drops: (Drop | Pull)[]; // together, as they're applied in one order
	next: number; // time for another drop
};

const dropTime = [12_000, 30_000]; // ms
const dropInterval = 4200; // for one phone (ms)
const firstInterval = 800; // between the first few (ms)
const headStart = 45_000; // how much has already happened when it starts (ms)
const fadeTime = 10_000; // ms
const blobs = "circles" as "circles" | "waves"; // how their shapes are made, to compare
const dropSpeed = [2.3, 3.9]; // px per second, on average. So those that grow for longer get larger
// Pulls. Further than their reach would fold the ink over, and close to that makes it sharp.
const pullDistance = [0.45, 0.75]; // relative to the reach
const ownPullChance = 0.6; // that a blob is stretched while it grows
const ownPullReach = [0.75, 1]; // relative to the blob
const ownPullOffset = 0.4; // from the middle of the blob towards where it's pulled, so that side is drawn out
const stirChance = 0.5; // that something else is stirred when a blob starts
const stirReach = [55, 105]; // px
const stirTime = [14_000, 28_000]; // ms
// Circles: a blob is a circle with one or two others melted into it. Sizes are relative to the first.
const circleRadius = [0.35, 0.95];
const circleOverlap = [0.05, 0.35]; // part of the way from the edge to the middle
const melt = 0.32; // how far they flow into each other
// Waves: a blob is an oval with a few waves around its edge.
const ovalStretch = [1, 1.6]; // how much longer than wide
const waveHeight = [0.08, 0.26];
const outlineWaves = 9; // to save any shape with. More follow it more closely, but are slower
const dropsPerPhone = 24;
const maxDrops = 60; // more screens than this can fill get larger drops instead

// What's in here more often is used more often.
const inkColors: Drop["color"][] = [
	...(["lighter", "lighter", "lighter", "darker", "darker", "darker"] as const),
	...(["lightest", "lightest", "dark", "darkest", "darkest", "accent"] as const),
];

const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const between = ([min, max]: number[]) => random(min, max);
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];
const either = () => (Math.random() < 0.5 ? -1 : 1);
const isDrop = (move: Drop | Pull): move is Drop => "shape" in move;
const round = (value: number) => Math.round(value * 1000) / 1000;

// ---- Choosing, on the master

const phoneArea = 390 * 780;

// The parts of the picture that any screen shows. Groups show the same picture, so their screens can overlap, but these
// parts never do. Otherwise most drops would end up in the middle, which every group shows.
function visibleParts(): Box[] {
	const screens = groups.flatMap((group) => group.screens);
	const sorted = (edges: number[]) => [...new Set(edges)].sort((a, b) => a - b);
	const columns = sorted(screens.flatMap(({ x, width }) => [x, x + width]));
	const rows = sorted(screens.flatMap(({ y, height }) => [y, y + height]));
	const parts = columns.slice(1).flatMap((right, i) =>
		rows.slice(1).map((bottom, j) => ({
			x: columns[i],
			y: rows[j],
			width: right - columns[i],
			height: bottom - rows[j],
		})),
	);
	return parts.filter((part) => {
		const x = part.x + part.width / 2;
		const y = part.y + part.height / 2;
		return screens.some((s) => x > s.x && x < s.x + s.width && y > s.y && y < s.y + s.height);
	});
}

const areaOf = (parts: Box[]) => parts.reduce((sum, { width, height }) => sum + width * height, 0);
// Relative to one phone.
const totalArea = () => areaOf(visibleParts()) / phoneArea;

function pointOnScreen(parts = visibleParts()): Point {
	// Larger parts get more.
	let left = Math.random() * areaOf(parts);
	const part = parts.find(({ width, height }) => (left -= width * height) <= 0) ?? parts[0];
	return {
		x: part.x + part.width * Math.random(),
		y: part.y + part.height * Math.random(),
	};
}

// Away from the latest ones, so they're spread out and don't pile up. Also not right at the edge of one that's still
// growing, because the ink there is stretched so much that it would whip around the new one.
function freePlace(drops: Marbling["drops"], steps: Step[]) {
	const latest = drops.filter(isDrop).slice(-Math.ceil(clamp(totalArea() * 4, 4, 16)));
	const parts = visibleParts();
	const options = Array.from({ length: 24 }, () => {
		const { x, y } = pointOnScreen(parts);
		const place = beforeSteps({ x, y }, steps);
		const room = Math.min(500, ...latest.map((drop) => Math.hypot(drop.x - x, drop.y - y)));
		return { place, score: room - 6 * Math.hypot(place.x - x, place.y - y) };
	});
	return options.reduce((best, option) => (option.score > best.score ? option : best)).place;
}

// How far this point is outside of the melted circles, or inside if it's negative.
function outside(circles: (Point & { radius: number })[], x: number, y: number) {
	const sum = circles.reduce(
		(sum, circle) => sum + Math.exp((circle.radius - Math.hypot(x - circle.x, y - circle.y)) / melt),
		0,
	);
	return -melt * Math.log(sum);
}

// Two or three circles of different sizes, melted into one. Returns how far its edge is from the middle, at an angle.
function meltedCircles() {
	const circles = [{ x: 0, y: 0, radius: 1 }];
	let angle = random(0, Math.PI * 2);
	for (let i = pick([1, 2, 2]); i > 0; i--) {
		const radius = between(circleRadius);
		const distance = (1 + radius) * (1 - between(circleOverlap));
		circles.push({ x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, radius });
		angle += either() * random(1.3, 2.8);
	}
	// From the middle of the whole blob, so it grows evenly.
	const area = circles.reduce((sum, { radius }) => sum + radius * radius, 0);
	const middleX = circles.reduce((sum, { x, radius }) => sum + x * radius * radius, 0) / area;
	const middleY = circles.reduce((sum, { y, radius }) => sum + y * radius * radius, 0) / area;

	return (angle: number) => {
		let edge = 4;
		while (edge > 0.2 && outside(circles, middleX + Math.cos(angle) * edge, middleY + Math.sin(angle) * edge) > 0)
			edge -= 0.02;
		return edge;
	};
}

// An oval with two or three waves around it, that go up and down 2 to 5 times. Returns the same.
function wavyOval() {
	const stretch = between(ovalStretch);
	const turn = random(0, Math.PI * 2);
	const around = [2, 3, 4, 5].sort(() => Math.random() - 0.5).slice(0, pick([2, 3]));
	const waves = around.map((times) => ({
		times,
		height: between(waveHeight) * Math.min(1, 3 / times), // flatter if there are more, or it looks frayed
		shift: random(0, Math.PI * 2),
	}));
	return (angle: number) => {
		const oval = 1 / Math.hypot(Math.cos(angle - turn) / stretch, Math.sin(angle - turn));
		return (
			oval *
			Math.exp(waves.reduce((sum, wave) => sum + wave.height * Math.cos(angle * wave.times + wave.shift), 0))
		);
	};
}

// A random outline, different every time.
function newShape(): Point[] {
	const edge = blobs === "circles" ? meltedCircles() : wavyOval();
	const count = 72;
	const shape = Array.from({ length: outlineWaves }, () => ({ x: 0, y: 0 }));
	for (let i = 0; i < count; i++) {
		const angle = (i / count) * Math.PI * 2;
		const distance = Math.log(edge(angle));
		shape.forEach((wave, j) => {
			wave.x += (distance * Math.cos(angle * (j + 1)) * 2) / count;
			wave.y += (distance * Math.sin(angle * (j + 1)) * 2) / count;
		});
	}
	return shape.map(({ x, y }, j) => {
		const soften = Math.exp(-1.5 * ((j + 1) / outlineWaves) ** 2); // or sudden changes would leave ripples
		return { x: round(x * soften), y: round(y * soften) };
	});
}

// Its size compared to a circle, when the distances around it average out the same.
function sizeOf(shape: Point[]) {
	let sum = 0;
	for (let i = 0; i < 72; i++) sum += edgeAt(shape, Math.cos((i / 36) * Math.PI), Math.sin((i / 36) * Math.PI)) ** 2;
	return Math.sqrt(sum / 72);
}

function newPull(reach: number, angle: number) {
	const distance = reach * between(pullDistance);
	return {
		reach: Math.round(reach),
		by: { x: round(Math.cos(angle) * distance), y: round(Math.sin(angle) * distance) },
	};
}

// Adds one drop, starting at this time, and maybe pulls.
function addDrop(scene: Marbling, now: number): Marbling {
	const area = totalArea();
	let id = scene.drops[scene.drops.length - 1]?.id ?? 0;
	const start = Math.round(now);

	const count = Math.round(clamp(area * dropsPerPhone, 20, maxDrops));
	const scale = clamp(Math.sqrt((area * dropsPerPhone) / maxDrops), 1, 2);
	const steps = stepsAt(scene.drops, now);
	const shape = newShape();
	const older = scene.drops.filter(isDrop);
	const last = older[older.length - 1]?.color;
	const duration = Math.round(between(dropTime));
	const size = (duration / 1000) * between(dropSpeed) * scale;
	const drop: Drop = {
		id: ++id,
		start,
		duration,
		...freePlace(scene.drops, steps),
		radius: Math.round(size / sizeOf(shape)),
		shape,
		color: pick(inkColors.filter((ink) => ink !== last)),
	};
	const added: Marbling["drops"] = [drop];
	if (Math.random() < ownPullChance) {
		const angle = random(0, Math.PI * 2);
		added.push({
			id: ++id,
			start,
			duration,
			x: drop.x + Math.cos(angle) * size * ownPullOffset,
			y: drop.y + Math.sin(angle) * size * ownPullOffset,
			carriedBy: drop.carriedBy, // so it stays on the blob
			...newPull(size * between(ownPullReach), angle),
		});
	}
	if (Math.random() < stirChance) {
		added.push({
			id: ++id,
			start,
			duration: Math.round(between(stirTime)),
			...pointOnScreen(),
			carriedBy: [], // it's soft enough for ink to move through it
			...newPull(between(stirReach) * scale, random(0, Math.PI * 2)),
		});
	}

	// Drops and pulls only move older ink. So the oldest ones can go once they're invisible, and nothing else changes.
	let surplus = older.length + 1 - count;
	const drops = scene.drops.map((move, i) => {
		const changed = { ...move };
		if (isDrop(changed) && surplus-- > 0) changed.fade ??= start;
		// Nothing carries it any more, so it can do without those moves.
		if (move.carriedBy.every((carrier) => isFinished(steps, carrier))) {
			changed.carriedBy = [];
			({ x: changed.x, y: changed.y } = steps[i].center);
		}
		return changed;
	});
	const first = drops.findIndex((move) => isDrop(move) && (move.fade === undefined || now <= move.fade + fadeTime));
	return {
		...scene,
		drops: [...(first === -1 ? [] : drops.slice(first)), ...added],
		next: now + dropInterval / clamp(area, 1, maxDrops / dropsPerPhone),
	};
}

// Starts as if it has been going for a while, so there's something to see right away.
function firstScene(now: number): Marbling {
	const begin = now - headStart;
	let scene: Marbling = { pattern: "marbling", start: now, drops: [], next: 0 };
	const amount = Math.round(clamp(totalArea() * 3, 3, 9));
	for (let i = 0; i < amount; i++) scene = addDrop(scene, begin + i * firstInterval);
	while (scene.next <= now) scene = addDrop(scene, scene.next);
	return scene;
}

// ---- Moving the ink

// The point that's being moved. Reused, as this runs for thousands of points in every frame.
const point: Point = { x: 0, y: 0 };

// How far a drop or pull is, from 0 to 1, and its size or how far it pulls at that moment.
type DropStep = { id: number; progress: number; center: Point; shape: Point[]; size: number };
type PullStep = { id: number; progress: number; center: Point; shape: null; reach: number; by: Point };
type Step = DropStep | PullStep;

function createStep(move: Drop | Pull, progress: number, center: Point): Step {
	const { id } = move;
	const eased = ease(progress);
	if (isDrop(move)) {
		return { id, progress, center, shape: move.shape, size: move.radius * Math.sqrt(eased) }; // the area grows evenly
	}
	const by = { x: move.by.x * eased, y: move.by.y * eased };
	return { id, progress, center, shape: null, reach: move.reach, by };
}

// How far the edge of a shape is from its middle, in the direction of this unit vector.
function edgeAt(shape: Point[], x: number, y: number) {
	let sum = 0;
	// The cosine and sine of the angle, then of twice the angle and so on.
	let cos = x;
	let sin = y;
	for (const wave of shape) {
		sum += wave.x * cos + wave.y * sin;
		const next = cos * x - sin * y;
		sin = sin * x + cos * y;
		cos = next;
	}
	return Math.exp(sum);
}

// Moves the point straight out from the middle, just far enough to make room for the drop.
// With back it does the opposite, and returns whether that's possible: nothing was moved to the inside of a drop.
function push(step: DropStep, back = false) {
	const { shape, size, center } = step;
	if (size < 0.01) return true;
	const dx = point.x - center.x;
	const dy = point.y - center.y;
	const distance = Math.max(Math.sqrt(dx * dx + dy * dy), 1e-6);
	const edge = (size * edgeAt(shape, dx / distance, dy / distance)) / distance;
	const scale = 1 + (back ? -1 : 1) * edge * edge;
	if (scale <= 0) return false;
	point.x = center.x + dx * Math.sqrt(scale);
	point.y = center.y + dy * Math.sqrt(scale);
	return true;
}

// Drags the point along. Also the opposite with back, which is always possible.
function pull({ center, reach, by }: PullStep, back = false) {
	const { x, y } = point;
	// There's no formula for the way back, but guessing again and again gets closer to it every time.
	for (let i = back ? 20 : 1; i > 0; i--) {
		const dx = point.x - center.x;
		const dy = point.y - center.y;
		const far = (dx * dx + dy * dy) / (reach * reach);
		if (far > 9) break; // too little to see, and most points are
		const strength = (back ? -1 : 1) * Math.exp(-far);
		point.x = x + by.x * strength;
		point.y = y + by.y * strength;
	}
	return true;
}

const apply = (step: Step, back = false) => (step.shape ? push(step, back) : pull(step, back));

// Puts the point on the edge of the drop itself, at this angle.
function placeOnEdge(step: DropStep, angle: number) {
	const { shape, size, center } = step;
	const x = Math.cos(angle);
	const y = Math.sin(angle);
	const edge = size * edgeAt(shape, x, y);
	point.x = center.x + x * edge;
	point.y = center.y + y * edge;
}

const progressOf = ({ start, duration }: Move, now: number) => clamp((now - start) / duration);

// How far all drops and pulls are at this time.
function stepsAt(drops: Marbling["drops"], now: number) {
	const steps: Step[] = [];
	for (const move of drops) {
		point.x = move.x;
		point.y = move.y;
		if (move.carriedBy.length) {
			for (const step of steps) if (move.carriedBy.includes(step.id)) apply(step);
		}
		steps.push(createStep(move, progressOf(move, now), { x: point.x, y: point.y }));
	}
	return steps;
}

const isFinished = (steps: Step[], id: number) => steps.every((step) => step.id !== id || step.progress === 1);

// Where a new drop has to be before everything that's still going, so they bring it to this position now.
function beforeSteps({ x, y }: Point, steps: Step[]) {
	const carriedBy: number[] = [];
	point.x = x;
	point.y = y;
	for (const step of [...steps].reverse()) {
		// Drops that it lies on top of don't move it, as they don't move their own ink.
		if (step.progress < 1 && apply(step, true)) carriedBy.unshift(step.id);
	}
	return { ...point, carriedBy };
}

// The outline of a drop. Points are known by their angle on the original drop, so more can be added later on.
type Ink = { drop: Drop; isNear: boolean; angles: number[]; x: number[]; y: number[] }; // where they are after all finished steps

// Moves the point of an outline on through these steps. Those before its own don't matter.
function advance({ drop }: Ink, angle: number, steps: Step[]) {
	for (const step of steps) {
		if (step.id > drop.id) apply(step);
		else if (step.id === drop.id && step.shape) placeOnEdge(step, angle);
	}
}

const firstPoints = 48;
const maxPoints = 1500; // of one outline
const maxLength = 12; // of a straight piece (px)
const maxBend = 1; // length times angle. Lower is smoother
const minLength = 2; // pieces this short are never split (px)
const margin = 100; // around the screen, where outlines are still smooth (px)

// Adds points where the outline will be too coarse once every known step is finished. Only near this screen.
function refine(ink: Ink, finished: Step[], ahead: Step[], view: Box) {
	const endX: number[] = [];
	const endY: number[] = [];
	ink.angles.forEach((angle, i) => {
		point.x = ink.x[i];
		point.y = ink.y[i];
		advance(ink, angle, ahead);
		endX.push(point.x);
		endY.push(point.y);
	});
	const left = view.x - margin;
	const top = view.y - margin;
	const right = view.x + view.width + margin;
	const bottom = view.y + view.height + margin;
	// Everything it does until the next drop is between where it is now and where it ends up.
	ink.isNear =
		Math.max(...ink.x, ...endX) > left &&
		Math.min(...ink.x, ...endX) < right &&
		Math.max(...ink.y, ...endY) > top &&
		Math.min(...ink.y, ...endY) < bottom;
	if (!ink.isNear) return;
	for (let pass = 0; pass < 8; pass++) {
		const count = ink.angles.length;
		if (count >= maxPoints) return;
		const headings = endX.map((x, i) => Math.atan2(endY[(i + 1) % count] - endY[i], endX[(i + 1) % count] - x));
		const bends = headings.map((heading, i) => {
			const bend = Math.abs(heading - headings[(i + count - 1) % count]);
			return Math.min(bend, Math.PI * 2 - bend);
		});
		let added = 0;
		// From the end, so the places of earlier points stay the same.
		for (let i = count - 1; i >= 0 && count + added < maxPoints; i--) {
			const j = (i + 1) % count;
			const [x1, y1, x2, y2] = [endX[i], endY[i], endX[j], endY[j]];
			if (Math.max(x1, x2) < left || Math.min(x1, x2) > right) continue;
			if (Math.max(y1, y2) < top || Math.min(y1, y2) > bottom) continue;
			const length = Math.hypot(x2 - x1, y2 - y1);
			if (length < minLength || (length < maxLength && length * Math.max(bends[i], bends[j]) < maxBend)) continue;
			const following = i === count - 1 ? Math.PI * 2 : ink.angles[i + 1];
			const angle = (ink.angles[i] + following) / 2;
			advance(ink, angle, finished);
			ink.angles.splice(i + 1, 0, angle);
			ink.x.splice(i + 1, 0, point.x);
			ink.y.splice(i + 1, 0, point.y);
			advance(ink, angle, ahead);
			endX.splice(i + 1, 0, point.x);
			endY.splice(i + 1, 0, point.y);
			added++;
		}
		if (!added) return;
	}
}

// What this screen has worked out so far. Follows from the scene, and only saves doing it again for every frame.
let start = 0; // of the scene it belongs to
let inks: Ink[] = [];
let lastFinished = 0; // ids
let lastKnown = 0;
let refinedFor: Point = { x: 0, y: 0 }; // the corner of the view at that time

// Returns the steps that aren't finished yet.
function update(scene: Marbling, now: number, view: Box) {
	if (scene.start !== start) {
		start = scene.start;
		inks = [];
		lastFinished = lastKnown = 0;
	}
	const { drops } = scene;
	const latest = drops[drops.length - 1].id;
	const isNew = latest !== lastKnown;
	if (isNew) {
		const known = new Map(drops.filter(isDrop).map((drop) => [drop.id, drop]));
		inks = inks.filter(({ drop }) => known.has(drop.id));
		for (const ink of inks) ink.drop = known.get(ink.drop.id)!; // it may have started to fade
		for (const drop of drops) {
			if (drop.id <= lastKnown || !isDrop(drop)) continue;
			const angles = Array.from({ length: firstPoints }, (_, i) => (i / firstPoints) * Math.PI * 2);
			inks.push({ drop, isNear: true, angles, x: angles.map(() => drop.x), y: angles.map(() => drop.y) });
		}
		lastKnown = latest;
	}

	// Steps can happen at the same time, but they're always applied in order. So one is only finished if all before it are too.
	const steps = stepsAt(drops, now);
	const done: Step[] = [];
	for (const step of steps) {
		if (step.id <= lastFinished) continue;
		if (step.progress < 1) break;
		done.push(step);
		lastFinished = step.id;
	}
	if (done.length) {
		for (const ink of inks) {
			ink.angles.forEach((angle, i) => {
				point.x = ink.x[i];
				point.y = ink.y[i];
				advance(ink, angle, done);
				ink.x[i] = point.x;
				ink.y[i] = point.y;
			});
		}
	}
	// A new place in the group shows other ink, which has only been refined where this screen was.
	if (isNew || Math.hypot(view.x - refinedFor.x, view.y - refinedFor.y) > margin / 2) {
		refinedFor = { x: view.x, y: view.y };
		const final = stepsAt(drops, Infinity);
		const finished = final.filter(({ id }) => id <= lastFinished);
		const ahead = final.filter(({ id }) => id > lastFinished);
		for (const ink of inks) refine(ink, finished, ahead, view);
	}
	return steps.filter(({ id }) => id > lastFinished);
}

const surface = createSurface();

export const marbling: Pattern<Marbling> = {
	name: "marbling",
	items: surface.items,
	grouped: true,

	next(current, now) {
		if (!current) return firstScene(now);
		return now < current.next ? null : addDrop(current, now);
	},

	draw(scene, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const active = update(scene, now, view);

		// The oldest first, as new drops can lie inside older ones.
		for (const ink of inks) {
			const { drop, angles, x, y } = ink;
			const opacity = drop.fade === undefined ? 1 : 1 - ease((now - drop.fade) / fadeTime);
			if (!ink.isNear || now <= drop.start || opacity <= 0) continue;
			context.beginPath();
			for (let i = 0; i < angles.length; i++) {
				point.x = x[i];
				point.y = y[i];
				advance(ink, angles[i], active);
				context.lineTo(point.x, point.y);
			}
			context.globalAlpha = opacity;
			context.fillStyle = colors[drop.color];
			context.fill();
		}
		context.globalAlpha = 1;
	},
};
