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
const settled = 25_000; // a gear stays at least this long (ms)
const turnover = 200_000; // more gears means more replacements, to get round to all of them in time (ms)
const maxGears = 80;
// The older a gear is, the more it may take to replace it, so none stays for more than about three minutes. Gears that
// connect many others are the hardest.
const limits = [
	{
		age: 0, // ms
		replaced: 5, // gears that go at once
		empty: 0.58, // the largest part of a screen without gears during the replacement
		tries: 80,
	},
	{ age: 80_000, replaced: 7, empty: 0.7, tries: 300 },
	{ age: 125_000, replaced: 12, empty: 0.82, tries: 600 },
];
const maxAdded = 5; // at once, after the first new ones
const searchBudget = 2; // how long to search for new gears in every frame (ms), so the animation doesn't stutter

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

// Hardly different from one of the others, so it would look like that one came back.
const isRepeat = (gear: Gear, others: Gear[]) =>
	others.some((other) => gear.teeth === other.teeth && distance(gear, other) < 60);

// A search that pauses after every small step, so it can be spread over many frames.
type Search<T> = Generator<void, T>;

// Fills up a screen: the gear of a certain size that covers most of what's still empty.
function* fillingGear(gears: Gear[], leaving: Gear[], free: Point[], size: Size, module: number): Search<Gear | null> {
	const winners: Gear[] = [];
	const score = (gear: Gear) =>
		fits(gear, gears, module) && !isRepeat(gear, leaving) ? gainOf(gear, free, module) : 0;
	for (let step = 0; step < 7; step++) {
		yield;
		const singles = range(18).map(() => besideOne(pick(gears), pick(sizes[size]), module));
		const doubles = range(12).flatMap(() => besideTwo(pick(gears), pick(gears), pick(sizes[size]), module));
		const winner = best([...singles, ...doubles], score);
		if (winner) winners.push(winner);
	}
	return best(winners, score);
}

// Crosses a gap: the gear that comes closest to a point on another screen.
function bridgingGear(gears: Gear[], target: Point, module: number) {
	const nearest = [...gears].sort((a, b) => distance(a, target) - distance(b, target)).slice(0, 4);
	const options = range(60).map(() => {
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
// If others are leaving, it only makes up for those.
function* extend(existing: Gear[], module: number, earliest: number, leaving: Gear[] = []): Search<Gear[]> {
	const gears = [...existing];
	const add = (gear: Gear) =>
		gears.push(withShade({ ...gear, start: Math.max(gear.start, earliest) }, gears, module));
	const isFull = () => gears.length >= maxGears || (leaving.length > 0 && gears.length - existing.length >= maxAdded);

	const screens = samplePoints();
	for (const [i, { x, y, width, height }] of layout.screens.entries()) {
		const target = { x: x + width * random(0.35, 0.65), y: y + height * random(0.3, 0.7) };
		while (!isFull() && uncovered(screens[i], gears, module).length > screens[i].length * 0.75) {
			yield;
			const gear = bridgingGear(gears, target, module);
			if (!gear) break;
			add(gear);
		}
	}
	while (!isFull()) {
		const free = uncovered(screens.flat(), gears, module);
		const order = pick<Size[]>([
			["large", "medium", "small"],
			["large", "medium", "small"],
			["medium", "small", "large"],
			["small", "medium", "large"],
		]);
		let gear: Gear | null = null;
		for (const size of order) gear = gear ?? (yield* fillingGear(gears, leaving, free, size, module));
		if (!gear) break;
		add(gear);
	}
	return gears;
}

function firstGear(now: number): Gear {
	const screen = pick(layout.screens);
	return {
		x: Math.round(screen.x + screen.width * random(0.3, 0.7)),
		y: Math.round(screen.y + screen.height * random(0.3, 0.7)),
		teeth: pick(sizes.large),
		phase: 0,
		direction: 1,
		shade: "lighter",
		design: round(Math.random(), 3),
		start: Math.round(now + notice),
		leave: null,
	};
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

// The gears that can stay next to some new ones: those that fit, and are still connected to them.
function remainingWith(added: Gear[], gears: Gear[], module: number) {
	const free = gears.filter((other) => fits(other, added, module));
	const connected = new Set(groupsOf([...added, ...free], module)[0]);
	return added.every((gear) => connected.has(gear)) ? free.filter((other) => connected.has(other)) : [];
}

const anySize = () => pick(sizes[pick<Size>(["large", "large", "medium", "small"])]);

// One or two gears that connect two parts of the train, or null if this try didn't work out. The teeth have to match
// at both ends. With two gears that's always possible somewhere, as the first can be at any angle.
function linkBetween(from: Gear[], to: Gear[], earlier: Gear[], module: number): Gear[] | null {
	for (let i = 0; i < 25; i++) {
		const a = pick(from);
		const b = pick(to);
		const middle = Math.random() < 0.3 ? null : besideOne(a, anySize(), module, angleTo(a, b) + random(-1.4, 1.4));
		if (middle && !fits(middle, [a, b, ...earlier], module)) continue;
		const others = middle ? [a, b, middle, ...earlier] : [a, b, ...earlier];
		const last = besideTwo(middle ?? a, b, anySize(), module).find((gear) => fits(gear, others, module));
		if (last) return middle ? [middle, last] : [last];
	}
	return null;
}

// New gears to take over from an old one. If it connected parts of the train, they do that too.
function* takeOver(old: Gear, gears: Gear[], module: number): Search<Gear[] | null> {
	const rest = gears.filter((gear) => gear !== old);
	const reach = radiusOf(old.teeth, module) + 4 * radiusOf(sizes.small[0], module);
	const isNear = (gear: Gear) => distance(gear, old) < reach + radiusOf(gear.teeth, module);
	const groups = groupsOf(rest, module).sort((a, b) => b.length - a.length);
	if (groups.length === 1) {
		// Small gears fit in more easily, so without this they'd take over.
		const screen = layout.screens.find((screen) => isInside(old, screen));
		const needsLarge = screen && !rest.some((gear) => isLarge(gear) && isInside(gear, screen));
		const near = rest.filter(isNear);
		return near.length ? [besideOne(pick(near), needsLarge ? pick(sizes.large) : anySize(), module)] : null;
	}
	const added: Gear[] = [];
	for (const group of groups.slice(1)) {
		yield;
		const link = linkBetween(groups[0].filter(isNear), group.filter(isNear), added, module);
		if (link) added.push(...link); // or else that part has to go, if it's small enough
	}
	return added.length ? added : null;
}

// Replaces one of the oldest gears, together with those in the way of the new ones, and fills up the space that's left.
// All of it lands together, so the train is whole again right away. Null if it didn't find a good way.
function* replace(gears: Gear[], module: number, now: number): Search<Gear[] | null> {
	const leave = Math.round(now + notice);
	const start = Math.round(leave + growTime * 0.6); // the old ones are small enough by then
	const points = samplePoints();
	const emptyPart = (train: Gear[]) =>
		points.map((some) => uncovered(some, train, module).length / Math.max(some.length, 1));
	const before = emptyPart(gears);
	const oldest = gears.filter((gear) => now - gear.start > settled).sort((a, b) => a.start - b.start);
	for (const old of oldest.slice(0, 4)) {
		const [limit] = limits.filter(({ age }) => now - old.start >= age).slice(-1);
		let chosen: { added: Gear[]; kept: Gear[]; empty: number } | null = null;
		let found = 0;
		for (let i = 0; i < limit.tries && found < 3; i++) {
			yield;
			const added = yield* takeOver(old, gears, module);
			if (!added) continue;
			const kept = remainingWith(
				added,
				gears.filter((gear) => gear !== old),
				module,
			);
			const gone = gears.filter((gear) => !kept.includes(gear));
			if (!kept.length || gone.length > limit.replaced || added.some((gear) => isRepeat(gear, gone))) continue;
			if (limit === limits[0] && gone.some((gear) => now - gear.start < settled)) continue;
			// Only counts screens where something goes away.
			const empty = Math.max(...emptyPart(kept).map((part, i) => (part > before[i] ? part : 0)));
			if (empty > limit.empty) continue;
			found++;
			if (!chosen || empty < chosen.empty) chosen = { added, kept, empty };
		}
		if (!chosen) continue;
		const { added, kept } = chosen;
		const train = [...kept];
		for (const gear of added) train.push(withShade({ ...gear, start }, train, module));
		const leaving = gears.filter((gear) => !kept.includes(gear)).map((gear) => ({ ...gear, leave }));
		return [...leaving, ...(yield* extend(train, module, start, leaving))];
	}
	return null;
}

// The search that's going on, on the master. It's only valid as long as the gears are still the same.
let search: { steps: Search<Gear[] | null>; gears: Gear[]; began: number } | null = null;

// Searches on for a moment. Returns the new gears once it's done.
function continueSearch(now: number): Gear[] | null {
	if (!search) return null;
	const { steps, gears, began } = search;
	const frameStart = performance.now();
	do {
		const { done, value } = steps.next();
		if (!done) continue;
		search = null;
		if (!value) return null;
		// The times were chosen when the search began.
		const passed = Math.round(now - began);
		return value.map((gear) => {
			if (gears.includes(gear)) return gear;
			return gear.leave === null
				? { ...gear, start: gear.start + passed }
				: { ...gear, leave: gear.leave + passed };
		});
	} while (performance.now() - frameStart < searchBudget);
	return null;
}

// The layout that the train was last made for, so only a change of it is a reason to look again.
let filledLayout = "";
let filledAt = -Infinity;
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
			const drive: Drive = { position: 0, from: 0, to: 0, start: now, duration: 1 };
			drive.from = drive.to = pick([-1, 1]) * random(speed.min, speed.max);
			filledLayout = ""; // the other gears follow right after this
			filledAt = -Infinity;
			return {
				pattern: "gears",
				module: round(random(moduleSize.min, moduleSize.max), 1),
				gears: [firstGear(now)],
				drive,
				nextSwap: now + settled + growTime,
			};
		}
		const { module, drive } = current;
		if (now >= drive.start + drive.duration) return { ...current, drive: nextDrive(drive, now) };

		if (search && search.gears !== current.gears) search = null;
		if (search) {
			const gears = continueSearch(now);
			if (!gears) return null;
			const pause = Math.min(random(swapPause.min, swapPause.max), turnover / gears.length);
			return { ...current, gears, nextSwap: Math.max(current.nextSwap, now + pause) };
		}
		// One change at a time.
		if (current.gears.some(({ leave }) => leave !== null)) {
			const present = current.gears.filter(({ leave }) => leave === null || now < leave + growTime);
			return present.length < current.gears.length ? { ...current, gears: present } : null;
		}
		const moved = describeLayout();
		if (moved !== filledLayout && now > filledAt + refillInterval) {
			filledLayout = moved;
			filledAt = now;
			const steps = extend(prune(current.gears, module), module, now + notice);
			search = { steps, gears: current.gears, began: now };
		} else if (now >= current.nextSwap) {
			search = { steps: replace(current.gears, module, now), gears: current.gears, began: now };
		}
		return null;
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
