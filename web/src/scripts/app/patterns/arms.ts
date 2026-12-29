// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
// The grid slowly tilts in time: arms run later towards one side. Across and down each drift between being
// level, with arms in sync, and random tilts.
// Even slower and less often, the grid itself skews: rows and columns turn diagonal, around the arm in the middle.
// Now and then the arms slowly move apart or closer together, also around the arm in the middle, at the same size.
// All arms also grow thicker and thinner together, too slowly to see it happen.
// Their corners slowly get rounder and sharper too, and their ends flatter and more pointed.
// Now and then they flip: another point stays where it is and becomes the base, and the old base comes loose.
// Mostly that's the tip, but sometimes a joint in between. Then two shorter arms turn around the same base.
// Every screen shows its own grid around its own middle, instead of a part of the big picture.
import paper from "paper";
import { palette, random } from "../../color";
import { background, gridSize, hue, type Box, type Pattern } from "../canvas";
import {
	clamp,
	continueDrift,
	driftAt,
	endOf,
	firstDrift,
	gridOf,
	placeOf,
	valueAt,
	type Drift,
	type DriftOptions,
	type Move,
	type Offset,
	type Skew,
} from "../drift";
import { createSurface } from "../surface";

// How late the last arms are (ms). Positive is towards the right or bottom edge, negative towards the left or
// top, and 0 is level. Arms at the opposite edge are on time. Arms only ever run late, as moves aren't known
// in advance.
type Tilt = { x: number; y: number };
type Arms = {
	pattern: "arms";
	base: Offset; // of the middle arm, in grid sizes from the middle of the screen. Changes with every flip
	anchor: number; // which point of the arm is the base, from 0 at one end up to segmentCount at the other
	// For each segment, how it turns: its moves in order, from what the latest arm still has to do up to what comes
	// next. The same for every arm. First the segments before the anchor, then those after it, both starting at the
	// base. Angles are in degrees clockwise, relative to the segment before it: 0 is straight on and 180 is folded
	// back. For a segment at the base, 0 is up. They can go past 360, for turning further round.
	moves: Move[][];
	tilt: Drift;
	skew: Drift;
	spread: Move; // how far apart the arms are, as a fraction of the grid size. Changes at a constant speed
	thickness: Move; // of every arm, as a fraction of the grid size
	// The shape of every arm, from 0 to 1. Values outside of that count as the nearest, so it stays there for a while.
	roundness: Move; // of the corners, at both the ends and the joints
	flatness: Move; // of the ends, from pointed to flat. Only shows when they aren't fully round
	flipping: boolean; // waiting for every joint to come to rest, to flip then
	nextToss: number; // when to toss a coin for the next flip, in server time (ms)
};

// Fractions of the grid size, so changing that zooms in or out.
const segmentCount = 3; // add one to get another joint
const segmentLength = 0.5; // the same for all, so an arm still looks the same after flipping
const thickness = { min: 0.11, max: 0.28 }; // drifts between these
const reach = segmentCount * segmentLength + thickness.max * Math.SQRT1_2; // of a straight arm, up to the corner of a square end

// Random for every move (ms). The shortest pause also gives every screen time to receive the move.
const pause = { min: 500, max: 4000 };
// When every joint is at rest, one wakes up with a short pause (ms) and a turn large enough to notice (degrees).
// A move that reaches a screen slightly late barely shows, because it starts gently.
const wakeUp = { pause: { min: 50, max: 800 }, minTurn: 90 };
const duration = { min: 2000, max: 9000 };
const maxSpeed = 120; // of a joint, halfway through its move (degrees per second). Large turns take longer if needed
const tossInterval = { min: 4000, max: 10_000 }; // between coin tosses for flipping
const flipChance = 0.5; // at every toss
const middleChance = 0.25; // how often a flip picks a joint in between as the base, instead of an end
// Where joints can stop: every multiple of 45, 60 and 90 degrees.
const stops = Array.from({ length: 360 }, (_, angle) => angle).filter((angle) => angle % 45 === 0 || angle % 60 === 0);
const foldWeight = 2; // how many times as likely a joint folds its segment back onto the one before it
// Joints more often stop at angles from the same family as another joint, which looks more symmetrical.
const families = [45, 60]; // every multiple, except 0 and 180, as those are in both
const matchWeight = 2; // how many times as likely as other angles
const longWayChance = 0.25; // how often a joint takes the long way round

// How tilt and skew change.
const tilting: DriftOptions = {
	size: { min: 100, max: 1000 }, // how late the last arms are (ms). x and y add up in one corner
	smallBias: 2,
	levelChance: 0.2,
	duration: { min: 6000, max: 8000 }, // keep well above 3000, or arms can move backwards while x and y both change
	pause: { min: 8000, max: 12_000 },
};
const skewing: DriftOptions = {
	// In spacings per row or column, which is the tangent of the angle. The most is 30 degrees, to match the arms.
	size: { min: 0.05, max: Math.tan(Math.PI / 6) },
	smallBias: 2,
	levelChance: 0.2,
	speed: 0.000009, // from straight to 30 degrees takes about 64 seconds
	pause: { min: 6000, max: 8000 },
};

// A value that keeps changing to any other that's different enough.
type Variation = {
	min: number;
	max: number;
	minChange: number;
	duration: { min: number; max: number }; // ms
	pause: { min: number; max: number }; // ms
};

// How the thickness changes. The shortest pause also gives every screen time to receive the next change.
const thickening: Variation = {
	...thickness,
	minChange: 0.06, // enough to notice afterwards
	duration: { min: 25_000, max: 40_000 },
	pause: { min: 1000, max: 4000 },
};

// How the spread changes. It starts at the center and goes up to the offset to either side of it. At the least the
// arms overlap a lot, and at the most a straight arm just reaches the next one.
const spread = { center: 1.32, offset: 0.32 };
const spreading: Variation = {
	min: spread.center - spread.offset,
	max: spread.center + spread.offset,
	minChange: 0.2,
	duration: { min: 10_000, max: 20_000 },
	pause: { min: 10_000, max: 45_000 }, // long enough to settle at every new size
};

// How the roundness and flatness change, each in its own time.
const shaping: Variation = {
	min: -0.3, // below 0 and above 1, so it often gets fully square, round or pointed
	max: 1.3,
	minChange: 0.5,
	duration: { min: 15_000, max: 30_000 },
	pause: { min: 1000, max: 6000 },
};

const surface = createSurface();

// The same direction, from 0 up to 360.
const normalize = (angle: number) => ((angle % 360) + 360) % 360;

const inFamily = (angle: number, family: number) => angle % family === 0 && angle % 180 !== 0;

// The angle that folds a segment onto the one before it, or at the base onto the other arm, if there is one.
function foldOf(joint: number, targets: number[], anchor: number) {
	if (joint !== 0 && joint !== anchor) return 180;
	const isMiddle = anchor > 0 && anchor < targets.length;
	return isMiddle ? normalize(targets[joint === 0 ? anchor : 0]) : null;
}

// At least the smallest turn away, whichever way round. Targets are where all joints are heading, or resting.
function randomStop(joint: number, targets: number[], anchor: number, minTurn: number) {
	const fold = foldOf(joint, targets, anchor);
	// After a flip, the other arm can point in a direction that isn't one of the stops.
	const all = fold === null || stops.includes(fold) ? stops : [...stops, fold];
	const options = all.filter((angle) => {
		const clockwise = normalize(angle - targets[joint]);
		return Math.min(clockwise, 360 - clockwise) >= minTurn;
	});
	const others = targets.filter((_, i) => i !== joint);
	const matching = families.filter((family) => others.some((angle) => inFamily(angle, family)));
	const weights = options.map((angle) => {
		if (angle === fold) return foldWeight;
		return matching.some((family) => inFamily(angle, family)) ? matchWeight : 1;
	});
	let pick = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
	return options.find((_, i) => (pick -= weights[i]) < 0)!;
}

// The same direction as the target, but counted on from the current angle.
function turnTowards(from: number, target: number) {
	const clockwise = normalize(target - from);
	const counterclockwise = clockwise - 360;
	const [short, long] = clockwise <= 180 ? [clockwise, counterclockwise] : [counterclockwise, clockwise];
	return from + (Math.random() < longWayChance ? long : short);
}

// By default any turn to a different direction, after a normal pause.
function nextMove(
	joint: number,
	targets: number[],
	anchor: number,
	now: number,
	options = { pause, minTurn: 1 },
): Move {
	const from = targets[joint];
	const to = turnTowards(from, randomStop(joint, targets, anchor, options.minTurn));
	// Easing makes the middle of a move pi / 2 times as fast as its average.
	const shortest = ((Math.abs(to - from) * Math.PI) / 2 / maxSpeed) * 1000;
	return {
		from,
		to,
		start: now + random(options.pause.min, options.pause.max),
		duration: Math.max(random(duration.min, duration.max), shortest),
	};
}

// Sets off every joint from rest: a random one wakes up, and the others follow in their own time. Each takes into
// account where the ones before it are going.
function firstMoves(angles: number[], anchor: number, now: number) {
	const targets = [...angles];
	const firstJoint = Math.floor(Math.random() * angles.length);
	return angles.map((_, joint) => {
		const move = nextMove(joint, targets, anchor, now, joint === firstJoint ? wakeUp : undefined);
		targets[joint] = move.to;
		return [move];
	});
}

// To any other value that's different enough.
function nextVariation(from: number, now: number, { min, max, minChange, duration, pause }: Variation): Move {
	const below = Math.max(from - minChange - min, 0); // how much room there is on either side
	const above = Math.max(max - from - minChange, 0);
	const pick = random(0, below + above);
	return {
		from,
		to: pick < below ? min + pick : from + minChange + pick - below,
		start: now + random(pause.min, pause.max),
		duration: random(duration.min, duration.max),
	};
}

const firstVariation = (now: number, options: Variation) =>
	nextVariation(random(options.min, options.max), now, options);

// Unlike the other variations, this one doesn't start and stop gently.
const spreadAt = ({ from, to, start, duration }: Move, time: number) => mix(from, to, clamp((time - start) / duration));

// How late an arm is (ms).
function lagAt({ x, y }: paper.Point, tilt: Tilt, view: Box) {
	const along = (size: number, position: number) => {
		const across = clamp(position); // arms outside the screen are as late as those at the edge
		return Math.abs(size) * (size > 0 ? across : 1 - across);
	};
	return along(tilt.x, (x - view.x) / view.width) + along(tilt.y, (y - view.y) / view.height);
}

const nextToss = (now: number) => now + random(tossInterval.min, tossInterval.max);

// The angle of one joint. Before its first move, it's still where that starts.
const angleAt = (moves: Move[], time: number) =>
	valueAt(
		moves.reduce((current, move) => (move.start <= time ? move : current)),
		time,
	);

// Adds the next move as soon as the last one is done, and drops those that even the latest arm is done with.
// If that leaves every joint at rest, it wakes up again, so the arm never rests for long.
function continueMoves({ moves: allMoves, anchor }: Arms, joint: number, now: number) {
	const moves = allMoves[joint];
	const last = moves.at(-1)!;
	if (endOf(last) > now) return moves;
	const targets = allMoves.map((queue) => queue.at(-1)!.to);
	const allAtRest = allMoves.flat().every((move) => move.start > now || endOf(move) <= now);
	const all = [...moves, nextMove(joint, targets, anchor, now, allAtRest ? wakeUp : undefined)];
	return all.filter((_, i) => i === all.length - 1 || all[i + 1].start > now - 2 * tilting.size.max);
}

// The direction of every segment, away from the base. 0 is up.
function directionsOf(angles: number[], anchor: number) {
	let direction = 0;
	return angles.map((angle, i) => (direction = i === 0 || i === anchor ? angle : direction + angle));
}

// Where the segments start and end, from one end of the arm to the other. The base is the one at the anchor.
function pointsOf(base: paper.Point, angles: number[], anchor: number, spacing: number) {
	const directions = directionsOf(angles, anchor);
	const pointsAlong = (directions: number[]) => {
		let point = base;
		return directions.map((direction) => {
			// Paper.js measures angles from the right.
			point = point.add(new paper.Point({ length: segmentLength * spacing, angle: direction - 90 }));
			return point;
		});
	};
	return [...pointsAlong(directions.slice(0, anchor)).reverse(), base, ...pointsAlong(directions.slice(anchor))];
}

// Any other point of the arm to become the base: mostly an end, sometimes a joint in between.
function nextAnchor(anchor: number) {
	const isEnd = (point: number) => point === 0 || point === segmentCount;
	const pickEnd = Math.random() >= middleChance;
	const options = Array.from({ length: segmentCount + 1 }, (_, point) => point).filter(
		(point) => point !== anchor && isEnd(point) === pickEnd,
	);
	return options[Math.floor(Math.random() * options.length)];
}

// The angles that describe the same arm from another anchor.
function reanchor(angles: number[], from: number, to: number) {
	const directions = directionsOf(angles, from);
	// From one end of the arm to the other, so those before the anchor point the other way.
	const along = [
		...directions
			.slice(0, from)
			.reverse()
			.map((direction) => direction + 180),
		...directions.slice(from),
	];
	const outward = [
		...along
			.slice(0, to)
			.reverse()
			.map((direction) => direction + 180),
		...along.slice(to),
	];
	return outward.map((direction, i) => normalize(i === 0 || i === to ? direction : direction - outward[i - 1]));
}

// Lets every joint finish its move, but cancels moves that haven't started. Those about to start
// still go ahead, because other screens may not hear about it in time. So does a joint's only move.
function prepareFlip(scene: Arms, now: number): Arms {
	const moves = scene.moves.map((queue) => queue.filter((move, i) => i === 0 || move.start <= now + pause.min));
	return { ...scene, flipping: true, moves };
}

// Describes the same arm from another point. Only once every joint of every arm is at rest, so nothing jumps.
function flip(scene: Arms, now: number): Arms {
	const angles = scene.moves.map((queue) => queue.at(-1)!.to);
	const anchor = nextAnchor(scene.anchor);
	const point = pointsOf(new paper.Point(scene.base.x, scene.base.y), angles, scene.anchor, 1)[anchor];
	const spread = spreadAt(scene.spread, now);
	const { x, y } = point.divide(spread); // in spacings
	const middle = placeOf(Math.round(-x), Math.round(-y), { x, y }, driftAt(scene.skew, now));
	return {
		...scene,
		// The arm that is now nearest to the middle becomes the middle one, which the grid skews and spreads around.
		base: { x: middle.x * spread, y: middle.y * spread },
		anchor,
		moves: firstMoves(reanchor(angles, scene.anchor, anchor), anchor, now),
		flipping: false,
		nextToss: nextToss(now),
	};
}

// The base of every arm. Includes arms that start outside the screen but can reach into it.
function basesOf({ x, y, width, height }: Box, base: Offset, skew: Skew, spread: number) {
	const spacing = gridSize * spread;
	const margin = reach / spread;
	const offset = { x: base.x / spread, y: base.y / spread };
	return gridOf(width / 2 / spacing + margin, height / 2 / spacing + margin, skew, offset).map(
		(place) => new paper.Point(x + width / 2 + place.x * spacing, y + height / 2 + place.y * spacing),
	);
}

type Shape = { roundness: number; flatness: number }; // from 0 to 1

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

// Adds the outside of a joint, or an end, which is like a joint that's folded back. It's drawn through 3 points: a tip
// in the middle and a shoulder on either side. Less flatness pulls the shoulders back. Roundness moves all of them
// towards a circle, and curves the lines between them.
// The direction is where it sticks out, and the spread is how far it goes to either side of that (radians): a quarter
// turn for an end, less for a joint. The radius is half the width of the arm.
function addCorner(
	context: CanvasRenderingContext2D,
	center: paper.Point,
	direction: number,
	spread: number,
	radius: number,
	roundness: number,
	flatness: number,
) {
	const cos = Math.cos(spread);
	const sin = Math.sin(spread);
	// Where the edges of the segments would meet, cut off before that gets too long. A right angle just fits.
	const cutoff = 1 + (Math.SQRT2 - 1) * Math.sin(2 * spread);
	const tip = Math.min(1 / cos, cutoff);
	const edge = Math.min(sin / cos, (cutoff - cos) / sin) * flatness; // how far the edges continue
	// How far the handles of a curve are from its ends, to draw this part of a circle.
	const handle = (4 / 3) * Math.tan(spread / 8) * roundness;

	// Along the direction and across it, with a radius of 1.
	const shoulder = {
		x: mix(cos + edge * sin, Math.cos(spread / 2), roundness),
		y: mix(sin - edge * cos, Math.sin(spread / 2), roundness),
	};
	const bend = { x: Math.sin(spread / 2) * handle, y: Math.cos(spread / 2) * handle };
	const top = mix(tip, 1, roundness);

	const right = { x: Math.cos(direction) * radius, y: Math.sin(direction) * radius };
	const at = (x: number, y: number): [number, number] => [
		center.x + x * right.x - y * right.y,
		center.y + x * right.y + y * right.x,
	];
	const curve = (...[x1, y1, x2, y2, x, y]: [number, number, number, number, number, number]) =>
		context.bezierCurveTo(...at(x1, y1), ...at(x2, y2), ...at(x, y));

	context.moveTo(...at(cos - 1, -sin)); // starts inside the arm, to leave no gap
	context.lineTo(...at(cos, -sin));
	curve(cos + sin * handle, -sin + cos * handle, shoulder.x - bend.x, -shoulder.y - bend.y, shoulder.x, -shoulder.y);
	curve(shoulder.x + bend.x, -shoulder.y + bend.y, top, -handle, top, 0);
	curve(top, handle, shoulder.x + bend.x, shoulder.y - bend.y, shoulder.x, shoulder.y);
	curve(shoulder.x - bend.x, shoulder.y + bend.y, cos + sin * handle, sin - cos * handle, cos, sin);
	context.lineTo(...at(cos - 1, sin));
	context.closePath();
}

// Fills one arm, from its points. Every part goes round the same way, so they join up where they overlap.
function drawArm(context: CanvasRenderingContext2D, points: paper.Point[], width: number, shape: Shape) {
	const { roundness, flatness } = shape;
	const radius = width / 2;
	const directions = points.slice(1).map((point, i) => Math.atan2(point.y - points[i].y, point.x - points[i].x));
	context.beginPath();
	directions.forEach((direction, i) => {
		const from = points[i];
		const to = points[i + 1];
		const x = -Math.sin(direction) * radius;
		const y = Math.cos(direction) * radius;
		context.moveTo(from.x - x, from.y - y);
		context.lineTo(to.x - x, to.y - y);
		context.lineTo(to.x + x, to.y + y);
		context.lineTo(from.x + x, from.y + y);
		context.closePath();

		if (i === 0) return;
		const difference = direction - directions[i - 1];
		const turn = Math.atan2(Math.sin(difference), Math.cos(difference)); // the short way round
		const spread = Math.abs(turn) / 2;
		if (spread < 0.001) return; // straight on
		const outside = directions[i - 1] + turn / 2 - (Math.sign(turn) * Math.PI) / 2;
		addCorner(context, from, outside, spread, radius, roundness, 1);
	});
	const addEnd = (point: paper.Point, direction: number) =>
		addCorner(context, point, direction, Math.PI / 2, radius, roundness, flatness);
	addEnd(points[0], directions[0] + Math.PI);
	addEnd(points.at(-1)!, directions.at(-1)!);
	context.fill();
}

export const arms: Pattern<Arms> = {
	name: "arms",
	items: surface.items,

	next(current, now) {
		if (!current) {
			// Starts folded up in the middle, so it looks like one short arm pointing up.
			const folded = Array.from({ length: segmentCount }, (_, joint) => (joint === 0 ? 0 : 180));
			return {
				pattern: "arms",
				base: { x: 0, y: 0 },
				anchor: 0,
				moves: firstMoves(folded, 0, now),
				tilt: firstDrift(now, tilting),
				skew: firstDrift(now, skewing),
				spread: nextVariation(spread.center, now, spreading),
				thickness: firstVariation(now, thickening),
				roundness: firstVariation(now, shaping),
				flatness: firstVariation(now, shaping),
				flipping: false,
				nextToss: nextToss(now),
			};
		}
		const tilt = continueDrift(current.tilt, now, tilting);
		const skew = continueDrift(current.skew, now, skewing);
		if (tilt !== current.tilt || skew !== current.skew) return { ...current, tilt, skew };
		if (now >= endOf(current.thickness)) {
			return { ...current, thickness: nextVariation(current.thickness.to, now, thickening) };
		}
		if (now >= endOf(current.spread)) {
			return { ...current, spread: nextVariation(current.spread.to, now, spreading) };
		}
		for (const key of ["roundness", "flatness"] as const) {
			if (now >= endOf(current[key])) return { ...current, [key]: nextVariation(current[key].to, now, shaping) };
		}
		if (current.flipping) {
			const { x, y } = driftAt(current.tilt, now);
			const latest = now - Math.abs(x) - Math.abs(y); // the time that the latest arm is at
			const allAtRest = current.moves.every((queue) => endOf(queue.at(-1)!) <= latest);
			return allAtRest ? flip(current, now) : null;
		}
		if (now >= current.nextToss) {
			return Math.random() < flipChance ? prepareFlip(current, now) : { ...current, nextToss: nextToss(now) };
		}
		// Each joint continues in its own time. The others carry on.
		const moves = current.moves.map((_, joint) => continueMoves(current, joint, now));
		return moves.some((queue, joint) => queue !== current.moves[joint]) ? { ...current, moves } : null;
	},

	draw(scene, now, view) {
		const { anchor, moves } = scene;
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.darkest);

		const context = surface.begin(view);
		context.fillStyle = colors.base;
		const width = valueAt(scene.thickness, now) * gridSize;
		const shape = {
			roundness: clamp(valueAt(scene.roundness, now)),
			flatness: clamp(valueAt(scene.flatness, now)),
		};
		const tilt = driftAt(scene.tilt, now);
		for (const base of basesOf(view, scene.base, driftAt(scene.skew, now), spreadAt(scene.spread, now))) {
			const time = now - lagAt(base, tilt, view);
			const angles = moves.map((queue) => angleAt(queue, time));
			drawArm(context, pointsOf(base, angles, anchor, gridSize), width, shape);
		}
	},
};
