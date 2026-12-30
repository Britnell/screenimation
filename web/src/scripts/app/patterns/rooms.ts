// A floor plan that never stops changing. Thick walls divide the area of all screens together into rooms, in a few shades of one colour.
// Walls slide, new rooms open like a drawer from the edge of another one, others close again, and now and then
// a new shade sweeps through a room.
// Sometimes the whole plan unfolds: its mirror image opens from one side, until both are the same size.
// The plan slowly gets fuller and emptier. Each time it fills up in another style: by the golden ratio, as a grid,
// as a spiral or as a symmetric building.
// Positions are parts of a room instead of pixels, so the plan still fills everything when screens are moved. Rooms
// stay about the same size: with more screens there are more of them.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Shade = "darker" | "base" | "lighter" | "lightest" | "accent";
type Move = { from: number; to: number; start: number; duration: number }; // in server time (ms)
type Axis = "x" | "y"; // the direction that something divides
type Room = {
	type: "room";
	shade: Shade;
	before: Shade; // what it was before the sweep
	sweep: Move; // from 0 to 1
	sweepAxis: Axis;
	sweepBack: boolean; // from the bottom or right instead
	core?: boolean; // the room that a spiral winds around
};
type Split = {
	type: "split";
	axis: Axis;
	wall: Move; // the position of the wall, from 0 to 1. Those are the walls around it, so then one side has no size
	first: Plan;
	second: Plan;
	closing?: "first" | "second"; // this side disappears when the wall arrives
};
// Two halves that are each other's mirror image. Only the first one is stored.
type Mirror = {
	type: "mirror";
	axis: Axis;
	middle: Move; // where the halves meet, from 0 to 1. It unfolds from one side to 0.5, and later folds up again
	gap: Move; // thickness of the wall in the middle, from 0 to 1. Without it, rooms run on to the other side
	half: Plan;
	folding?: boolean; // only one half stays when the middle arrives
};
type Plan = Room | Split | Mirror;
type Rooms = {
	pattern: "rooms";
	plan: Plan;
	style: keyof typeof styles;
	phase: "clear" | "build" | "hold";
	turn: number; // counts the rooms of a spiral, to go round
	double: boolean; // whether a symmetric plan unfolds in both directions
	stepsLeft: number; // of holding
	area: number; // that the plan was made for, in units of the model
	lastStep: number; // when something was last chosen, in server time (ms)
};

const lead = 600; // how long before anything moves it's chosen, so every screen has it in time (ms)
// These are for an area of about one phone. They grow with the area, see scaleOf.
const minInterval = 2500; // between two movements starting, if there are already two (ms)
const maxMoving = 3; // at once

const thickness = 20; // of the walls, in CSS pixels
const wallSpeed = 42; // CSS pixels per second, on average
const sweepSpeed = 55;
const duration = { min: 3500, max: 30_000 }; // of any movement (ms)
const gapDuration = 2500; // for the wall in the middle of a mirror to come or go (ms)

// The master plans in these units instead of pixels.
const unit = 400; // CSS pixels, about the width of a phone
const phoneArea = 1.9;
const maxScale = 8; // with even more screens rooms get larger, so the plan stays small enough to send all the time
const minSide = 0.19; // of any room

// How much of a room a new one takes, where walls can go, and how many rooms are left before it fills up again.
// All numbers of rooms and changes are for an area of about one phone.
const styles = {
	golden: { parts: [0.382], walls: [0.382, 0.618], clearTo: 5 },
	grid: { parts: [0.5, 0.333], walls: [0.333, 0.5, 0.667], clearTo: 5 },
	spiral: { parts: [0.382, 0.333], walls: [0.333, 0.382, 0.618, 0.667], clearTo: 4 },
	symmetric: { parts: [0.382, 0.333, 0.5], walls: [0.25, 0.382, 0.5, 0.618], clearTo: 4 },
};
const fullPlan = { min: 8, max: 11 }; // rooms
const fullMirror = { min: 10, max: 16 }; // the same for symmetric plans, with all copies
const holdSteps = { min: 7, max: 13 }; // changes while it's full
const doubleMirrorChance = 0.6; // how often a symmetric plan unfolds in both directions

// How light each shade is, to keep the whole plan about as bright. The average is on the light side, as the walls
// are dark.
const lightness: { [shade in Shade]: number } = { darker: -1, base: 0, lighter: 1, lightest: 1.7, accent: 0 };
const averageLightness = 0.45;
// For a room to get it if there aren't enough yet, about one per phone. It has to stay small, so once it has grown too large it gets another shade.
const accent = { chance: 0.3, maxArea: 0.24, tooLarge: 0.42 };
const recolorTries = 4; // how many rooms it compares, to find one that improves the balance

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const valueAt = ({ from, to, start, duration }: Move, now: number) =>
	from + (to - from) * ease((now - start) / duration);
const isDone = ({ start, duration }: Move, now: number) => now >= start + duration;
const pickRandom = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const still = (value: number): Move => ({ from: value, to: value, start: 0, duration: 1 });

// The distance is in units of the model.
function moveTo(from: number, to: number, distance: number, speed: number, now: number): Move {
	const time = ((Math.abs(distance) * unit) / speed) * 1000;
	return {
		from,
		to,
		start: Math.round(now + lead),
		duration: Math.round(Math.min(Math.max(time, duration.min), duration.max)),
	};
}

// From one edge to the other, in both directions.
type Box = { [axis in Axis]: [number, number] };
const other = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
const lengthOf = (box: Box, axis: Axis) => box[axis][1] - box[axis][0];
const areaOf = (box: Box) => lengthOf(box, "x") * lengthOf(box, "y");
const longestAxis = (box: Box): Axis => (lengthOf(box, "x") > lengthOf(box, "y") ? "x" : "y");
// All screens together.
const wholeModel = (): Box => ({ x: [0, layout.bounds.width / unit], y: [0, layout.bounds.height / unit] });
// How many phones would fit in it.
const scaleOf = (area: number) => Math.min(Math.max(area / phoneArea, 1), maxScale);

// ---- Choosing, only on the master. A step changes a copy of the plan. ----

type Place<T> = { item: T; box: Box; copies: number; replace: (plan: Plan) => void };

// Every room, split and mirror, with its size once everything has arrived. Leaves out rooms that are closing.
function survey(scene: Rooms) {
	const rooms: Place<Room>[] = [];
	const splits: Place<Split>[] = [];
	const mirrors: Place<Mirror>[] = [];
	function visit(item: Plan, box: Box, copies: number, replace: (plan: Plan) => void) {
		if (item.type === "room") {
			rooms.push({ item, box, copies, replace });
			return;
		}
		const [from, to] = box[item.axis];
		if (item.type === "mirror") {
			if (item.folding) {
				visit(item.half, box, copies, (plan) => (item.half = plan));
				return;
			}
			mirrors.push({ item, box, copies, replace });
			const half = { ...box, [item.axis]: [from, (from + to) / 2] };
			visit(item.half, half, copies * 2, (plan) => (item.half = plan));
			return;
		}
		const wall = from + (to - from) * item.wall.to;
		if (item.closing !== "first") {
			visit(item.first, { ...box, [item.axis]: [from, wall] }, copies, (plan) => (item.first = plan));
		}
		if (item.closing !== "second") {
			visit(item.second, { ...box, [item.axis]: [wall, to] }, copies, (plan) => (item.second = plan));
		}
		if (!item.closing) splits.push({ item, box, copies, replace });
	}
	visit(scene.plan, wholeModel(), 1, (plan) => (scene.plan = plan));
	return { rooms, splits, mirrors };
}

function movesIn(plan: Plan): Move[] {
	if (plan.type === "room") return [plan.sweep];
	if (plan.type === "mirror") return [plan.middle, ...movesIn(plan.half)];
	return [plan.wall, ...movesIn(plan.first), ...movesIn(plan.second)];
}

const isResting = (room: Plan, now: number): room is Room => room.type === "room" && isDone(room.sweep, now);
const smallestSide = ({ box }: Place<Room>) => Math.min(lengthOf(box, "x"), lengthOf(box, "y"));
const fits = (scene: Rooms) => survey(scene).rooms.every((room) => smallestSide(room) >= minSide);

const reversed = (move: Move): Move => ({ ...move, from: 1 - move.from, to: 1 - move.to });

// The mirror image of a plan.
function mirrored(plan: Plan, axis: Axis): Plan {
	if (plan.type === "room") {
		return { ...plan, sweepBack: plan.sweepAxis === axis ? !plan.sweepBack : plan.sweepBack };
	}
	if (plan.type === "mirror") {
		// Along its own axis, both halves already are each other's image. They only swap places.
		if (plan.axis !== axis) return { ...plan, half: mirrored(plan.half, axis) };
		return { ...plan, middle: reversed(plan.middle) };
	}
	const first = mirrored(plan.first, axis);
	const second = mirrored(plan.second, axis);
	if (plan.axis !== axis) return { ...plan, first, second };
	const closing = plan.closing && (plan.closing === "first" ? "second" : "first");
	return { ...plan, wall: reversed(plan.wall), closing, first: second, second: first };
}

// Removes rooms that have closed and halves that have folded away. Looks exactly the same before and after.
function tidy(plan: Plan, now: number): Plan {
	if (plan.type === "room") return plan;
	if (plan.type === "mirror") {
		const half = tidy(plan.half, now);
		if (!plan.folding || !isDone(plan.middle, now)) return { ...plan, half };
		return plan.middle.to === 1 ? half : mirrored(half, plan.axis);
	}
	const first = tidy(plan.first, now);
	const second = tidy(plan.second, now);
	if (plan.closing && isDone(plan.wall, now)) return plan.closing === "first" ? second : first;
	return { ...plan, first, second };
}

const touches = (a: Box, b: Box) =>
	(["x", "y"] as const).every((axis) => a[axis][0] < b[axis][1] + 0.01 && b[axis][0] < a[axis][1] + 0.01);

// A shade that differs from the rooms around it and keeps the plan about as bright as it was.
// A low cost is a good choice.
function chooseShade(scene: Rooms, box: Box, copies: number, replaced: Room | null): { shade: Shade; cost: number } {
	const rooms = survey(scene).rooms.filter(({ item }) => item !== replaced);
	const area = areaOf(box) * copies;
	const scale = scaleOf(areaOf(wholeModel()));
	if (
		area < accent.maxArea &&
		rooms.filter(({ item }) => item.shade === "accent").length < Math.round(scale) &&
		replaced?.shade !== "accent" &&
		Math.random() < accent.chance
	) {
		return { shade: "accent", cost: 0 };
	}
	const total = rooms.reduce((sum, room) => sum + areaOf(room.box) * room.copies * lightness[room.item.shade], 0);
	const covered = rooms.reduce((sum, room) => sum + areaOf(room.box) * room.copies, 0);
	const options = (["darker", "base", "lighter", "lightest"] as const).filter((shade) => shade !== replaced?.shade);
	const costs = options.map((shade) => {
		const balance = Math.abs((total + area * lightness[shade]) / (covered + area) - averageLightness);
		const same = rooms.filter((room) => room.item.shade === shade && touches(room.box, box)).length;
		// One room matters less in a larger plan, so the balance counts more.
		return balance * 4 * scale + same * 0.8 + (shade === "lightest" ? area * 2 : 0) + Math.random() * 0.6;
	});
	const cost = Math.min(...costs);
	return { shade: options[costs.indexOf(cost)], cost };
}

function sweepTo(room: Room, shade: Shade, box: Box, now: number) {
	room.before = room.shade;
	room.shade = shade;
	room.sweepAxis = Math.random() < 0.7 ? longestAxis(box) : pickRandom<Axis>(["x", "y"]);
	room.sweepBack = Math.random() < 0.5;
	room.sweep = moveTo(0, 1, lengthOf(box, room.sweepAxis), sweepSpeed, now);
}

const isTooLarge = ({ item, box, copies }: Place<Room>, now: number) =>
	item.shade === "accent" && isResting(item, now) && areaOf(box) * copies > accent.tooLarge;

// Every step returns whether it found something to do.
function recolor(scene: Rooms, now: number) {
	const places = survey(scene).rooms.filter(({ item }) => isResting(item, now));
	if (!places.length) return false;
	const tooLarge = places.find((place) => isTooLarge(place, now));
	const options = tooLarge ? [tooLarge] : Array.from({ length: recolorTries }, () => pickRandom(places));
	const { item, box, shade } = options
		.map((place) => ({ ...place, ...chooseShade(scene, place.box, place.copies, place.item) }))
		.reduce((best, option) => (option.cost < best.cost ? option : best));
	sweepTo(item, shade, box, now);
	return true;
}

// Opens a new room out of the edge of a large one, or of the core of a spiral.
function open(scene: Rooms, now: number) {
	const { rooms } = survey(scene);
	const bySize = [...rooms].sort((a, b) => areaOf(b.box) - areaOf(a.box));
	if (scene.style === "spiral" && !rooms.some(({ item }) => item.core)) bySize[0].item.core = true;
	const cores = bySize.filter(({ item }) => item.core);
	for (const { item: room, box, copies, replace } of [...cores, ...bySize]) {
		const axis: Axis = lengthOf(box, "y") * random(0.85, 1.15) > lengthOf(box, "x") ? "y" : "x";
		const part = pickRandom(styles[scene.style].parts);
		if (lengthOf(box, axis) * Math.min(part, 1 - part) < minSide) continue;
		// Round a spiral it's two times at the start and then two times at the end.
		const atEnd = room.core ? scene.turn % 4 > 1 : Math.random() < 0.5;
		const [from, to] = box[axis];
		const size = (to - from) * part;
		const newBox: Box = { ...box, [axis]: atEnd ? [to - size, to] : [from, from + size] };
		const { shade } = chooseShade(scene, newBox, copies, null);
		const added: Room = {
			type: "room",
			shade,
			before: shade,
			sweep: still(1),
			sweepAxis: axis,
			sweepBack: false,
		};
		replace({
			type: "split",
			axis,
			wall: moveTo(atEnd ? 1 : 0, atEnd ? 1 - part : part, size, wallSpeed, now),
			first: atEnd ? room : added,
			second: atEnd ? added : room,
		});
		scene.turn++;
		return true;
	}
	return false;
}

// Closes one of the smallest rooms. The one next to it takes its place.
function close(scene: Rooms, now: number) {
	const options = survey(scene).splits.flatMap(({ item, box }) =>
		(["first", "second"] as const)
			.filter((side) => isDone(item.wall, now) && isResting(item[side], now))
			.map((side) => ({ item, side, box, part: side === "first" ? item.wall.to : 1 - item.wall.to })),
	);
	if (!options.length) return false;
	const sizeOf = (option: (typeof options)[0]) => areaOf(option.box) * option.part;
	const { item, side, box, part } = options.reduce((a, b) => (sizeOf(b) < sizeOf(a) ? b : a));
	item.closing = side;
	const distance = lengthOf(box, item.axis) * part;
	item.wall = moveTo(item.wall.to, side === "first" ? 0 : 1, distance, wallSpeed, now);
	return true;
}

function slide(scene: Rooms, now: number) {
	const options = survey(scene).splits.filter(({ item }) => isDone(item.wall, now));
	for (const { item, box } of options.sort(() => Math.random() - 0.5)) {
		const { wall } = item;
		const position = pickRandom(styles[scene.style].walls.filter((other) => Math.abs(other - wall.to) > 0.08));
		item.wall = moveTo(wall.to, position, (position - wall.to) * lengthOf(box, item.axis), wallSpeed, now);
		if (fits(scene)) return true;
		item.wall = wall;
	}
	return false;
}

// Squeezes the whole plan into one half, while its mirror image opens from the edge on the other side.
function unfold(scene: Rooms, axis: Axis, now: number) {
	const atEnd = Math.random() < 0.5;
	const middle = moveTo(atEnd ? 1 : 0, 0.5, lengthOf(wholeModel(), axis) / 2, wallSpeed, now);
	const gap = { from: 1, to: 0, start: middle.start + middle.duration, duration: gapDuration };
	// The stored half is always the first one.
	const half = atEnd ? scene.plan : mirrored(scene.plan, axis);
	const before = scene.plan;
	scene.plan = { type: "mirror", axis, middle, gap, half };
	if (fits(scene)) return true;
	scene.plan = before;
	return false;
}

// Folds the outermost mirror up again. First the wall in the middle comes back.
function fold(scene: Rooms, now: number) {
	const { item, box } = survey(scene).mirrors[0];
	if (!isDone(item.gap, now)) return false;
	item.gap = { from: 0, to: 1, start: Math.round(now + lead), duration: gapDuration };
	item.middle = moveTo(0.5, pickRandom([0, 1]), lengthOf(box, item.axis) / 2, wallSpeed, now + gapDuration);
	item.folding = true;
	return true;
}

// The next step towards an empty plan, a full one, or just another one.
function takeStep(scene: Rooms, now: number): boolean {
	const { rooms, mirrors } = survey(scene);
	if (rooms.some((place) => isTooLarge(place, now))) return recolor(scene, now);
	const count = rooms.reduce((sum, { copies }) => sum + copies, 0);
	const area = areaOf(wholeModel());
	const scale = scaleOf(area);
	// Screens have come or gone, so it needs more or fewer rooms.
	if (area > scene.area * 1.5 || area < scene.area / 1.5) {
		scene.phase = area > scene.area ? "build" : "clear";
		scene.area = area;
	}

	if (scene.phase === "clear") {
		if (mirrors.length) return fold(scene, now) || recolor(scene, now);
		if (count > styles[scene.style].clearTo * scale) return close(scene, now) || recolor(scene, now);
		scene.phase = "build";
		scene.turn = Math.floor(random(0, 4));
		scene.double = Math.random() < doubleMirrorChance;
	}
	const isSymmetric = scene.style === "symmetric";
	if (scene.phase === "build") {
		if (isSymmetric && mirrors.length < (scene.double ? 2 : 1)) {
			if (mirrors.length && !isDone(mirrors[0].item.middle, now)) return recolor(scene, now);
			const axis = mirrors.length ? other(mirrors[0].item.axis) : pickRandom<Axis>(["x", "y"]);
			return unfold(scene, axis, now) || close(scene, now) || recolor(scene, now);
		}
		const full = isSymmetric ? fullMirror : fullPlan;
		const isFull = count >= random(full.min, full.max) * scale;
		if (!isFull && open(scene, now)) return true;
		scene.phase = "hold";
		scene.stepsLeft = Math.round(random(holdSteps.min, holdSteps.max) * scale);
		for (const { item } of rooms) delete item.core;
	}
	if (scene.stepsLeft-- <= 0) {
		scene.phase = "clear";
		scene.style = pickRandom((Object.keys(styles) as Rooms["style"][]).filter((name) => name !== scene.style));
	}
	return Math.random() < 0.6 ? slide(scene, now) || recolor(scene, now) : recolor(scene, now) || slide(scene, now);
}

// If there was nothing to do, it doesn't try again in every frame.
let nextTry = 0;

// Returns null if enough is moving already.
function advance(current: Rooms, now: number): Rooms | null {
	const moving = movesIn(current.plan).filter((move) => !isDone(move, now + lead)).length;
	const scale = scaleOf(areaOf(wholeModel()));
	const interval = minInterval / scale;
	const isSoon = now < current.lastStep + (moving > scale ? interval : Math.min(interval, lead));
	if (moving >= maxMoving * scale || isSoon) return null;
	if (now < nextTry) return null;
	const before = JSON.stringify(current);
	const scene: Rooms = JSON.parse(before);
	scene.plan = tidy(scene.plan, now);
	if (takeStep(scene, now)) scene.lastStep = Math.round(now);
	if (JSON.stringify(scene) !== before) return scene;
	nextTry = now + 300;
	return null;
}

// Runs through the first changes in advance, so it starts with a full plan that is already moving.
function start(now: number): Rooms {
	let scene: Rooms = {
		pattern: "rooms",
		plan: {
			type: "room",
			shade: "base",
			before: "base",
			sweep: still(1),
			sweepAxis: "y",
			sweepBack: false,
		},
		style: pickRandom(["golden", "grid", "spiral"]),
		phase: "build",
		turn: 0,
		double: false,
		stepsLeft: 0,
		area: areaOf(wholeModel()),
		lastStep: 0,
	};
	const warmUp = 120_000;
	nextTry = 0;
	for (let time = now - warmUp; time < now; time += 250) scene = advance(scene, time) ?? scene;
	return scene;
}

// ---- Drawing ----

type Fill = { box: Box; shade: Shade };
// How much of half a wall is on each side of a box, from 0 to 1. Always 1, except in the middle of a mirror.
type Insets = Box;

function fillsOf(plan: Plan, box: Box, insets: Insets, halfWall: number, now: number): Fill[] {
	if (plan.type === "room") return fillsOfRoom(plan, box, insets, halfWall, now);
	const { axis } = plan;
	const [from, to] = box[axis];
	const [before, after] = insets[axis];

	if (plan.type === "mirror") {
		const middle = from + (to - from) * valueAt(plan.middle, now);
		const gap = valueAt(plan.gap, now);
		const beforeMiddle = gap * Math.max(after, Math.min((to - middle) / halfWall, 1));
		const afterMiddle = gap * Math.max(before, Math.min((middle - from) / halfWall, 1));
		const copy = mirrored(plan.half, axis);
		return [
			...fillsOf(
				plan.half,
				{ ...box, [axis]: [from, middle] },
				{ ...insets, [axis]: [before, beforeMiddle] },
				halfWall,
				now,
			),
			...fillsOf(
				copy,
				{ ...box, [axis]: [middle, to] },
				{ ...insets, [axis]: [afterMiddle, after] },
				halfWall,
				now,
			),
		];
	}

	const wall = from + (to - from) * valueAt(plan.wall, now);
	// Where there's no wall at the edge, a new one grows from nothing.
	const afterWall = Math.max(before, Math.min((wall - from) / halfWall, 1));
	const beforeWall = Math.max(after, Math.min((to - wall) / halfWall, 1));
	return [
		...fillsOf(
			plan.first,
			{ ...box, [axis]: [from, wall] },
			{ ...insets, [axis]: [before, beforeWall] },
			halfWall,
			now,
		),
		...fillsOf(
			plan.second,
			{ ...box, [axis]: [wall, to] },
			{ ...insets, [axis]: [afterWall, after] },
			halfWall,
			now,
		),
	];
}

function fillsOfRoom(room: Room, box: Box, insets: Insets, halfWall: number, now: number): Fill[] {
	// Without a wall it goes on a little further, so there's no thin line in the middle of a mirror.
	const inside = (axis: Axis): [number, number] => {
		const [before, after] = insets[axis];
		return [box[axis][0] + (before ? before * halfWall : -0.5), box[axis][1] - (after ? after * halfWall : -0.5)];
	};
	const floor: Box = { x: inside("x"), y: inside("y") };
	if (lengthOf(floor, "x") <= 0 || lengthOf(floor, "y") <= 0) return [];
	const swept = valueAt(room.sweep, now);
	if (swept >= 1) return [{ box: floor, shade: room.shade }];
	const { sweepAxis: axis, sweepBack } = room;
	const [from, to] = floor[axis];
	const edge = sweepBack ? to - (to - from) * swept : from + (to - from) * swept;
	return [
		{ box: floor, shade: room.before },
		{ box: { ...floor, [axis]: sweepBack ? [edge, to] : [from, edge] }, shade: room.shade },
	];
}

export const rooms: Pattern<Rooms> = {
	name: "rooms",
	items: surface.items,

	next: (current, now) => (current ? advance(current, now) : start(now)),

	draw({ plan }, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.darkest); // the walls
		const context = surface.begin(view);
		const everything: Box = { x: [0, layout.bounds.width], y: [0, layout.bounds.height] };
		const everywhere: Insets = { x: [1, 1], y: [1, 1] };
		for (const { box, shade } of fillsOf(plan, everything, everywhere, thickness / 2, now)) {
			const [left, right] = box.x;
			const [top, bottom] = box.y;
			if (right < view.x || left > view.x + view.width) continue;
			if (bottom < view.y || top > view.y + view.height) continue;
			context.fillStyle = colors[shade];
			context.fillRect(left, top, right - left, bottom - top);
		}
	},
};
