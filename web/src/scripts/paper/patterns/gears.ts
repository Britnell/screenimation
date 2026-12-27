// One big gear train that lies over all screens and the gaps between them. Every gear is in mesh with its neighbours,
// so the motion passes from phone to phone: if one turns, they all do.
// One drive turns the whole train. It keeps changing speed, and now and then eases to a stop and turns back.
// Every few seconds a gear shrinks out of mesh, and others of a different size grow in and take over. If the
// screens move, the train grows along.
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
type Gear = Point & {
	teeth: number;
	// Where its teeth are when the drive is at 0, as a part of the way from one tooth to the next.
	phase: number;
	direction: 1 | -1; // clockwise or not, if the drive goes forward. Always the opposite of its neighbours
	shade: "lighter" | "base" | "lightest" | "accent";
	design: number; // from 0 to 1, decides its spokes and holes
	start: number; // when it starts to grow, in server time (ms)
	leave: number | null; // when it starts to shrink
};
// How far the train has turned, in teeth, as that's the same for every gear. The speed goes from one value to another.
type Drive = {
	position: number; // at the start
	from: number; // teeth per second
	to: number;
	start: number; // in server time (ms). Until then it keeps the first speed
	duration: number; // ms
};
type Gears = {
	pattern: "gears";
	module: number; // the size of the teeth: a gear is this many px wide per tooth. The same for all, or they don't fit
	gears: Gear[]; // the coordinates are the same as those of the screens
	drive: Drive;
	nextSwap: number; // when another gear is replaced, in server time (ms)
};

const moduleSize = { min: 17, max: 21 }; // px, random for every run
// Numbers of teeth. Below 10 they would cut into each other.
const sizes = {
	small: [10, 11, 12],
	medium: [14, 15, 16, 17, 18],
	large: [21, 22, 23, 24, 25, 26, 27],
};
type Size = keyof typeof sizes;
// The shape of a tooth. The first two are in modules, so relative to its size.
const tipHeight = 0.75; // above the circle where two gears meet
const rootDepth = 1.05; // below it
const pressureAngle = (22 * Math.PI) / 180; // how slanted the sides are
const play = 3; // px between two teeth in mesh, so they never seem to overlap
const clearance = 5; // px between gears that aren't in mesh
const maxMismatch = 0.03; // how far a tooth can be off if a gear closes a loop, in teeth. Less than the play

const speed = { min: 0.4, max: 1.2 }; // teeth per second. A tooth is about 60 px
const reverseChance = 0.35; // at every change of speed
const speedChange = { min: 3500, max: 6500 }; // how long it takes (ms)
const steady = { min: 3000, max: 9000 }; // between changes (ms)

const growTime = 2600; // ms, also for shrinking
const stagger = 420; // between a gear and the ones that grow from it (ms)
const swapPause = { min: 4500, max: 9000 }; // between replacements (ms)
const notice = 800; // gives every screen time to receive a change (ms)
const refillInterval = 1500; // at most this often while someone moves the screens (ms)
const retryInterval = 300; // after not finding a gear to replace (ms)
const settled = 25_000; // a gear stays at least this long (ms)
const maxGears = 80;
const maxReplaced = 6; // at once
const maxLost = 0.6; // the largest part of a screen that can become empty at once
// The same for a gear that has been there this long (ms), as one that holds a screen together would never go.
const overdue = 240_000;
const maxLostOverdue = 0.9;
const maxAdded = 4; // at once, after the new gear itself

const sampleStep = 40; // px between the points that measure how full a screen is
const minGain = 5; // of those points have to be newly covered to add a gear
const minVisible = 0.22; // the least part of a new gear that has to be on screen and not on another gear

const surface = createSurface();
const pick = <T>(options: T[]) => options[Math.floor(Math.random() * options.length)];
const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (value: number, digits: number) => Number(value.toFixed(digits));

// ---- The drive ----

const speedAt = ({ from, to, start, duration }: Drive, now: number) =>
	from + (to - from) * ease((now - start) / duration);

// The speed added up over time.
function positionAt({ position, from, to, start, duration }: Drive, now: number) {
	const progress = clamp((now - start) / duration);
	const eased = progress / 2 - Math.sin(progress * Math.PI) / (2 * Math.PI);
	const after = Math.max(now - start - duration, 0);
	return position + (from * (now - start) + (to - from) * (eased * duration + after)) / 1000;
}

function nextDrive(drive: Drive, now: number): Drive {
	const start = now + random(steady.min, steady.max);
	const from = drive.to;
	const direction = Math.sign(from) * (Math.random() < reverseChance ? -1 : 1);
	return {
		position: positionAt(drive, start),
		from,
		to: direction * random(speed.min, speed.max),
		start,
		duration: random(speedChange.min, speedChange.max),
	};
}

// ---- Building the train, only on the master ----

const radiusOf = (teeth: number, module: number) => (teeth * module) / 2;

// Where the teeth of a gear are, seen in the direction of another: 0 is the middle of a tooth, 0.5 is a gap.
const toothAt = ({ teeth, phase }: Gear, angle: number) => (angle * teeth) / (2 * Math.PI) - phase;

const angleTo = (from: Point, to: Point) => Math.atan2(to.y - from.y, to.x - from.x);

const inMesh = (a: Gear, b: Gear, module: number) =>
	Math.abs(distance(a, b) - radiusOf(a.teeth + b.teeth, module)) < 0.5;

// How far the teeth of two gears are from fitting into each other's gaps, in teeth.
function mismatch(a: Gear, b: Gear) {
	const sum = toothAt(a, angleTo(a, b)) + toothAt(b, angleTo(b, a)) - 0.5;
	return Math.abs(sum - Math.round(sum));
}

// A gear that's in mesh with another one, if its middle is at the right distance.
function meshedGear(parent: Gear, place: Point, teeth: number, start: number): Gear {
	const gear: Gear = {
		x: round(place.x, 1),
		y: round(place.y, 1),
		teeth,
		phase: 0,
		direction: parent.direction === 1 ? -1 : 1,
		shade: "lighter",
		design: round(Math.random(), 3),
		start: Math.round(start),
		leave: null,
	};
	const phase = toothAt(gear, angleTo(gear, parent)) + toothAt(parent, angleTo(parent, gear)) - 0.5;
	gear.phase = round(phase - Math.floor(phase), 4);
	return gear;
}

// Either in mesh or free from each other.
function fitsWith(a: Gear, b: Gear, module: number) {
	if (inMesh(a, b, module)) return a.direction !== b.direction && mismatch(a, b) < maxMismatch;
	return distance(a, b) > radiusOf(a.teeth + b.teeth, module) + 2 * tipHeight * module + clearance;
}
const fits = (gear: Gear, others: Gear[], module: number) => others.every((other) => fitsWith(gear, other, module));

const isLarge = ({ teeth }: Gear) => teeth >= sizes.large[0];
const isSmall = ({ teeth }: Gear) => teeth <= sizes.small[sizes.small.length - 1];

// Next to one gear, at any angle.
function besideOne(parent: Gear, teeth: number, module: number, angle = random(0, 2 * Math.PI)) {
	const away = radiusOf(parent.teeth + teeth, module);
	const place = { x: parent.x + Math.cos(angle) * away, y: parent.y + Math.sin(angle) * away };
	return meshedGear(parent, place, teeth, parent.start + stagger);
}

// In mesh with both gears: the two places where that's possible. The teeth usually don't match, so try many sizes.
function besideTwo(a: Gear, b: Gear, teeth: number, module: number) {
	const between = distance(a, b);
	const toA = radiusOf(a.teeth + teeth, module);
	const toB = radiusOf(b.teeth + teeth, module);
	if (a.direction !== b.direction || between > toA + toB) return [];
	const turn = Math.acos((between ** 2 + toA ** 2 - toB ** 2) / (2 * between * toA));
	if (Number.isNaN(turn)) return [];
	return [turn, -turn].map((side) => besideOne(a, teeth, module, angleTo(a, b) + side));
}

// Points spread over all screens. The train should cover most of them.
const samplePoints = () =>
	layout.screens.map(({ x, y, width, height }) => {
		const points: Point[] = [];
		for (let top = sampleStep / 2; top < height; top += sampleStep)
			for (let left = sampleStep / 2; left < width; left += sampleStep) points.push({ x: x + left, y: y + top });
		return points;
	});

const covers = (gear: Gear, point: Point, module: number) =>
	distance(gear, point) < radiusOf(gear.teeth, module) + tipHeight * module;

const uncovered = (points: Point[], gears: Gear[], module: number) =>
	points.filter((point) => !gears.some((gear) => covers(gear, point, module)));

// The number of points that a gear adds. 0 if most of it would be out of sight.
function gainOf(gear: Gear, free: Point[], module: number) {
	const gain = free.filter((point) => covers(gear, point, module)).length;
	const area = Math.PI * radiusOf(gear.teeth, module) ** 2;
	return gain >= minGain && (gain * sampleStep ** 2) / area >= minVisible ? gain : 0;
}

function best(options: Gear[], score: (gear: Gear) => number) {
	let winner: Gear | null = null;
	let highest = 0;
	for (const option of options) {
		const value = score(option);
		if (value > highest) [winner, highest] = [option, value];
	}
	return winner;
}

const range = (count: number) => Array.from({ length: count }, (_, i) => i);

// Fills up a screen: the gear of a certain size that covers most of what's still empty.
function fillingGear(gears: Gear[], free: Point[], size: Size, module: number) {
	const singles = range(130).map(() => besideOne(pick(gears), pick(sizes[size]), module));
	const doubles = range(80).flatMap(() => besideTwo(pick(gears), pick(gears), pick(sizes[size]), module));
	return best([...singles, ...doubles], (gear) => (fits(gear, gears, module) ? gainOf(gear, free, module) : 0));
}

// Crosses a gap: the gear that comes closest to a point on another screen.
function bridgingGear(gears: Gear[], target: Point, module: number) {
	const nearest = [...gears].sort((a, b) => distance(a, target) - distance(b, target)).slice(0, 4);
	const options = range(160).map(() => {
		const parent = pick(nearest);
		const teeth = pick([...sizes.medium, ...sizes.large]);
		return besideOne(parent, teeth, module, angleTo(parent, target) + random(-1.2, 1.2));
	});
	return best(options, (gear) => (fits(gear, gears, module) ? 1 / (distance(gear, target) + 1) : 0));
}

function withShade(gear: Gear, gears: Gear[], module: number): Gear {
	const visible = layout.screens.some((screen) => isInside(gear, screen));
	if (!isLarge(gear) && visible && !gears.some(({ shade }) => shade === "accent"))
		return { ...gear, shade: "accent" };
	const taken = gears.filter((other) => inMesh(gear, other, module)).map(({ shade }) => shade);
	const options = (["lighter", "base", "lighter", "base", "lightest"] as const).filter(
		(shade) => !taken.includes(shade) && (!isLarge(gear) || shade !== "lightest"),
	);
	return { ...gear, shade: options.length ? pick(options) : "base" };
}

const distanceToBox = ({ x, y }: Point, box: Box) =>
	Math.hypot(
		Math.max(box.x - x, x - box.x - box.width, 0), //
		Math.max(box.y - y, y - box.y - box.height, 0),
	);

const isInside = ({ x, y }: Point, box: Box) =>
	x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;

// Adds gears until the train reaches and fills every screen. New ones start to grow after a certain time.
function extend(existing: Gear[], module: number, earliest: number, most = maxGears) {
	const gears = [...existing];
	const add = (gear: Gear) =>
		gears.push(withShade({ ...gear, start: Math.max(gear.start, Math.round(earliest)) }, gears, module));
	const isFull = () => gears.length >= maxGears || gears.length - existing.length >= most;

	const screens = samplePoints();
	layout.screens.forEach(({ x, y, width, height }, i) => {
		const target = { x: x + width * random(0.35, 0.65), y: y + height * random(0.3, 0.7) };
		while (!isFull() && uncovered(screens[i], gears, module).length > screens[i].length * 0.75) {
			const gear = bridgingGear(gears, target, module);
			if (!gear) break;
			add(gear);
		}
	});
	while (!isFull()) {
		const free = uncovered(screens.flat(), gears, module);
		const order = pick<Size[]>([
			["large", "medium", "small"],
			["large", "medium", "small"],
			["medium", "small", "large"],
			["small", "medium", "large"],
		]);
		let gear: Gear | null = null;
		for (const size of order) gear = gear ?? fillingGear(gears, free, size, module);
		if (!gear) break;
		add(gear);
	}
	return gears;
}

function firstGears(module: number, now: number) {
	const screen = pick(layout.screens);
	const first: Gear = {
		x: Math.round(screen.x + screen.width * random(0.3, 0.7)),
		y: Math.round(screen.y + screen.height * random(0.3, 0.7)),
		teeth: pick(sizes.large),
		phase: 0,
		direction: 1,
		shade: "lighter",
		design: Math.random(),
		start: now + notice,
		leave: null,
	};
	return extend([first], module, first.start);
}

// The groups of gears that are connected.
function groupsOf(gears: Gear[], module: number) {
	const left = new Set(gears);
	const groups: Gear[][] = [];
	for (const first of gears) {
		if (!left.delete(first)) continue;
		const group = [first];
		// Also visits the ones that are added on the way.
		for (const gear of group)
			for (const other of [...left])
				if (inMesh(gear, other, module)) {
					left.delete(other);
					group.push(other);
				}
		groups.push(group);
	}
	return groups;
}

// Lets go of gears that no screen can see, unless they connect others.
function prune(gears: Gear[], module: number) {
	const isSeen = (gear: Gear) =>
		layout.screens.some((screen) => distanceToBox(gear, screen) < radiusOf(gear.teeth, module) + module);
	let kept = gears;
	for (const gear of gears) {
		if (isSeen(gear) || kept.length === 1) continue;
		const rest = kept.filter((other) => other !== gear);
		if (groupsOf(rest, module).length === 1) kept = rest;
	}
	return kept;
}

// The gears that have to go to make room for a new one, and those that would then no longer be connected.
function inTheWayOf(gear: Gear, gears: Gear[], module: number) {
	const free = gears.filter((other) => fitsWith(gear, other, module));
	const connected = groupsOf([gear, ...free], module)[0];
	return gears.filter((other) => !connected.includes(other));
}

// Puts a new gear in the place of some others, and fills up the space that's left around it.
// Null if it didn't find a good one, then it tries again soon.
function swap(gears: Gear[], module: number, now: number): Gear[] | null {
	// Small gears fit in more easily, so without this they'd take over.
	const [bareScreen] = layout.screens
		.map((screen) => ({ screen, large: gears.filter((gear) => isLarge(gear) && isInside(gear, screen)).length }))
		.filter(({ large }) => large === 0)
		.sort(() => Math.random() - 0.5);
	const screen = bareScreen?.screen ?? pick(layout.screens);
	const size = bareScreen ? "large" : pick<Size>(["large", "medium", "small"]);
	const near = gears.filter((gear) => distanceToBox(gear, screen) < 2 * radiusOf(sizes.large[0], module));
	if (!near.length) return null;

	const leave = Math.round(now + notice);
	const start = leave + growTime * 0.8; // the old ones are almost gone by then
	const points = samplePoints();
	let chosen: { gear: Gear; old: Gear[]; score: number } | null = null;
	for (let i = 0; i < 25; i++) {
		const gear = { ...besideOne(pick(near), pick(sizes[size]), module), start };
		if (!isInside(gear, screen)) continue;
		const old = inTheWayOf(gear, gears, module);
		const isWorthIt = old.length > 0 && old.length <= maxReplaced && old.length < gears.length;
		if (!isWorthIt || old.some((other) => now - other.start < settled)) continue;
		if (old.some((other) => other.teeth === gear.teeth && distance(gear, other) < 60)) continue;
		const remaining = gears.filter((other) => !old.includes(other));
		const lost = points.map((some) => {
			const before = uncovered(some, gears, module).length;
			return (uncovered(some, remaining, module).length - before) / some.length;
		});
		const oldest = Math.max(...old.map((other) => now - other.start));
		if (Math.max(...lost) > (oldest > overdue ? maxLostOverdue : maxLost)) continue;
		// Rather replaces few gears, and those that have been there for long.
		const score = oldest / 40_000 - old.length;
		if (!chosen || score > chosen.score) chosen = { gear, old, score };
	}
	if (!chosen) return null;
	const { gear, old } = chosen;
	const rest = gears.filter((other) => !old.includes(other));
	const leaving = old.map((other, i) => ({ ...other, leave: leave + i * 120 }));
	const train = [...rest, withShade(gear, rest, module)];
	return [...leaving, ...extend(train, module, start + stagger, maxAdded)];
}

// The layout that the train was last made for, so only a change of it is a reason to look again.
let filledLayout = "";
let filledAt = -Infinity;
let triedAt = -Infinity; // to replace a gear
const describeLayout = () => layout.screens.map(({ x, y, width, height }) => [x, y, width, height]).join();

// ---- Drawing ----

const outlines = new Map<string, Path2D>();

// A gear around 0, with the first tooth to the right. The sides of the teeth are involutes, the curve that
// real gears have, so they roll over each other without a gap or an overlap.
function outlineOf(teeth: number, module: number) {
	const key = `${teeth} ${module}`;
	const known = outlines.get(key);
	if (known) return known;
	const radius = radiusOf(teeth, module);
	const base = radius * Math.cos(pressureAngle);
	const tip = radius + tipHeight * module;
	const root = radius - rootDepth * module;
	const involute = (angle: number) => Math.tan(angle) - angle;
	// Half the width of a tooth at a distance from the middle of the gear, as an angle.
	const halfWidth = (at: number) =>
		Math.PI / (2 * teeth) -
		play / 2 / radius +
		involute(pressureAngle) -
		involute(Math.acos(Math.min(base / at, 1)));
	const low = Math.max(base, root);
	const high = tip - 0.2 * module; // where the rounding of the tip starts
	const side = range(5).map((i) => {
		const at = low + ((high - low) * i) / 4;
		return { at, angle: halfWidth(at) };
	});
	const foot = { at: root, angle: Math.min(halfWidth(low) + 0.55 / teeth, Math.PI / teeth) };
	const path = new Path2D();
	for (let tooth = 0; tooth < teeth; tooth++) {
		const middle = (tooth / teeth) * 2 * Math.PI;
		const point = ({ at, angle }: { at: number; angle: number }): [number, number] => [
			Math.cos(middle + angle) * at,
			Math.sin(middle + angle) * at,
		];
		const mirrored = ({ at, angle }: { at: number; angle: number }) => ({ at, angle: -angle });
		const corner = { at: tip, angle: halfWidth(tip) };
		const top = { at: tip, angle: corner.angle * 0.6 };
		const crease = { at: root, angle: side[0].angle }; // rounds off the corner at the foot
		path.lineTo(...point(mirrored(foot)));
		path.quadraticCurveTo(...point(mirrored(crease)), ...point(mirrored(side[0])));
		side.forEach((step) => path.lineTo(...point(mirrored(step))));
		path.quadraticCurveTo(...point(mirrored(corner)), ...point(mirrored(top)));
		path.lineTo(...point(top));
		path.quadraticCurveTo(...point(corner), ...point(side[side.length - 1]));
		[...side].reverse().forEach((step) => path.lineTo(...point(step)));
		path.quadraticCurveTo(...point(crease), ...point(foot));
	}
	path.closePath();
	outlines.set(key, path);
	return path;
}

function circle(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
	context.moveTo(x + radius, y);
	context.arc(x, y, radius, 0, 2 * Math.PI);
}

// The part inside the teeth, in a slightly different colour.
function drawFace(context: CanvasRenderingContext2D, gear: Gear, module: number, colors: ReturnType<typeof palette>) {
	const inner = radiusOf(gear.teeth, module) - rootDepth * module;
	const face = { lighter: colors.base, base: colors.lighter, lightest: colors.lighter, accent: colors.accentDarker };
	context.fillStyle = face[gear.shade];
	context.beginPath();
	circle(context, 0, 0, inner - module * 0.55);
	context.fill();
	context.fillStyle = colors[gear.shade];
	context.beginPath();
	circle(context, 0, 0, inner * 0.26);
	context.fill();
}

// What's cut out of a gear, in the colour of the background.
function drawHoles(context: CanvasRenderingContext2D, gear: Gear, module: number, color: string) {
	if (isSmall(gear)) return;
	const { design } = gear;
	const large = isLarge(gear);
	const inner = radiusOf(gear.teeth, module) - rootDepth * module; // up to the teeth
	const variant = (design * 97) % 1; // independent of which design it is
	context.fillStyle = color;
	context.strokeStyle = color;
	context.lineCap = "round";
	context.lineJoin = "round";
	context.beginPath();
	const count = large ? 5 + Math.floor(variant * 4) : 3 + Math.floor(variant * 3);
	const step = (2 * Math.PI) / count;
	if (design < 0.3) {
		// Round holes.
		const middle = inner * 0.62;
		const size = Math.min(inner * 0.24, middle * Math.sin(step / 2) * 0.78);
		for (let i = 0; i < count; i++) circle(context, Math.cos(i * step) * middle, Math.sin(i * step) * middle, size);
		context.fill();
	} else if (design < 0.75) {
		// Straight or curved spokes: the holes in between, with round corners from the thick line around them.
		const bend = design < 0.52 ? 0 : 0.5;
		const line = module * 0.8;
		const from = inner * 0.34 + line / 2;
		const to = inner * 0.86 - line / 2;
		const spoke = module * (large ? 1.7 : 1.1) + line;
		for (let i = 0; i < count; i++) {
			const start = i * step;
			const edge = (at: number, side: number, turn: number): [number, number] => {
				const angle = start + turn + (side ? step - spoke / 2 / at : spoke / 2 / at);
				return [Math.cos(angle) * at, Math.sin(angle) * at];
			};
			const halfway = (from + to) / 2;
			context.moveTo(...edge(from, 0, 0));
			context.quadraticCurveTo(...edge(halfway, 0, bend * 0.2), ...edge(to, 0, bend));
			context.arc(0, 0, to, start + bend + spoke / 2 / to, start + bend + step - spoke / 2 / to);
			context.quadraticCurveTo(...edge(halfway, 1, bend * 0.2), ...edge(from, 1, 0));
			context.arc(0, 0, from, start + step - spoke / 2 / from, start + spoke / 2 / from, true);
			context.closePath();
		}
		context.lineWidth = line;
		context.fill();
		context.stroke();
	} else {
		// Long slots around the middle, in one or two rings.
		const rings = large ? [0.74, 0.45] : [0.66];
		context.lineWidth = inner * (large ? 0.13 : 0.2);
		rings.forEach((ring, i) => {
			const at = inner * ring;
			const slots = Math.max(count - 2 * i, 3);
			for (let slot = 0; slot < slots; slot++) {
				const start = ((slot + i / 2) / slots) * 2 * Math.PI;
				const end = start + (2 * Math.PI) / slots - (context.lineWidth + module) / at;
				context.moveTo(Math.cos(start) * at, Math.sin(start) * at);
				context.arc(0, 0, at, start, end);
			}
		});
		context.stroke();
	}
}

// From 0 to 1, while it grows, and back while it shrinks.
const scaleOf = ({ start, leave }: Gear, now: number) =>
	ease((now - start) / growTime) * (leave === null ? 1 : 1 - ease((now - leave) / growTime));

export const gears: Pattern<Gears> = {
	name: "gears",
	items: surface.items,

	next(current, now) {
		if (!current) {
			const module = round(random(moduleSize.min, moduleSize.max), 1);
			filledLayout = describeLayout();
			filledAt = now;
			const drive: Drive = { position: 0, from: 0, to: 0, start: now, duration: 1 };
			drive.from = drive.to = pick([-1, 1]) * random(speed.min, speed.max);
			return {
				pattern: "gears",
				module,
				gears: firstGears(module, now),
				drive,
				nextSwap: now + settled + growTime,
			};
		}
		const { module, drive } = current;
		if (now >= drive.start + drive.duration) return { ...current, drive: nextDrive(drive, now) };

		const isLeaving = ({ leave }: Gear) => leave !== null;
		const present = current.gears.filter(({ leave }) => leave === null || now < leave + growTime);
		const moved = describeLayout();
		if (moved !== filledLayout && now > filledAt + refillInterval && !present.some(isLeaving)) {
			filledLayout = moved;
			filledAt = now;
			return { ...current, gears: extend(prune(present, module), module, now + notice) };
		}
		if (now < current.nextSwap || present.some(isLeaving)) return null;
		const nextSwap = now + random(swapPause.min, swapPause.max);
		if (now < triedAt + retryInterval) return null;
		triedAt = now;
		const swapped = swap(present, module, now);
		return swapped && { ...current, nextSwap, gears: swapped };
	},

	draw(scene, now, view) {
		const { module, drive } = scene;
		const { bounds } = layout;
		const colors = palette(hue);
		background.fillColor = colors.darker as any;
		const context = surface.begin(view);
		const position = positionAt(drive, now);
		for (const gear of scene.gears) {
			const scale = scaleOf(gear, now);
			const x = gear.x - bounds.x;
			const y = gear.y - bounds.y;
			const reach = radiusOf(gear.teeth, module) + module;
			const isVisible =
				x > view.x - reach &&
				x < view.x + view.width + reach &&
				y > view.y - reach &&
				y < view.y + view.height + reach;
			if (scale <= 0 || !isVisible) continue;
			const turn = ((gear.phase + gear.direction * position) / gear.teeth) * 2 * Math.PI;
			context.save();
			context.translate(x, y);
			context.rotate(turn - gear.direction * (1 - scale)); // turns into place while it grows
			context.scale(scale, scale);
			context.fillStyle = colors[gear.shade];
			context.fill(outlineOf(gear.teeth, module));
			drawFace(context, gear, module, colors);
			drawHoles(context, gear, module, colors.darker);
			// The axle. All gears have the same.
			context.fillStyle = colors.darkest;
			context.beginPath();
			circle(context, 0, 0, module * 0.7);
			context.fill();
			context.restore();
		}
	},
};
