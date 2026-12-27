// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
// The grid slowly tilts in time: arms run later towards one side. Across and down each drift between being
// level, with arms in sync, and random tilts.
// Even slower and less often, the grid itself skews: rows and columns turn diagonal, around the arm in the middle.
// Now and then they flip: the tip stays where it is and becomes the base, and the old base comes loose.
// Every screen shows its own grid around its own middle, instead of a part of the big picture.
import paper from "paper";
import { lighterAndDarker, random } from "../../color";
import { background, gridSize, hue, type Box, type Pattern } from "../canvas";

// One gradual change from one value to another, such as a joint turning. Angles are in degrees clockwise, relative to the
// segment before it: 0 is straight on and 180 is folded back. For the base, 0 is up.
// They can go past 360, for turning further round.
type Move = {
	from: number;
	to: number;
	start: number; // in server time (ms). Until then it pauses
	duration: number; // ms
};
// How far the base of the middle arm is from the middle of the screen, in spacings. Changes with every flip.
type Offset = { x: number; y: number };
// How late the last arms are (ms). Positive is towards the right or bottom edge, negative towards the left or
// top, and 0 is level. Arms at the opposite edge are on time. Arms only ever run late, as moves aren't known
// in advance.
type Tilt = { x: number; y: number };
// How far each row is shifted sideways from the one above it (x), and each column down from the one to its left (y),
// in spacings. 0 is a straight grid.
type Skew = { x: number; y: number };
// The current or next change of x and y, independent of each other.
type Drift = { x: Move; y: Move };
type Arms = {
	pattern: "arms";
	base: Offset;
	// For each joint, starting at the base: its moves in order, from what the latest arm still has to do up to
	// what comes next. The same for every arm.
	moves: Move[][];
	tilt: Drift;
	skew: Drift;
	flipping: boolean; // waiting for every joint to come to rest, to flip then
	nextToss: number; // when to toss a coin for the next flip, in server time (ms)
};

// Fractions of the grid size, which is the spacing between arms, so changing that zooms in or out.
const segmentCount = 3; // add one to get another joint
const segmentLength = 0.5; // the same for all, so an arm still looks the same after flipping
const thickness = 0.18;
const reach = segmentCount * segmentLength + thickness / 2; // of a straight arm

// Random for every move (ms). The shortest pause also gives every screen time to receive the move.
const pause = { min: 500, max: 4000 };
// When every joint is at rest, one wakes up with a short pause (ms) and a turn large enough to notice (degrees).
// A move that reaches a screen slightly late barely shows, because it starts gently.
const wakeUp = { pause: { min: 50, max: 800 }, minTurn: 90 };
const duration = { min: 2000, max: 9000 };
const tossInterval = { min: 4000, max: 10_000 }; // between coin tosses for flipping
const flipChance = 0.5; // at every toss
// Where joints can stop: every multiple of 45, 60 and 90 degrees.
const stops = Array.from({ length: 360 }, (_, angle) => angle).filter((angle) => angle % 45 === 0 || angle % 60 === 0);
const foldWeight = 2; // how many times as likely a joint folds its segment back onto the one before it
// Joints more often stop at angles from the same family as another joint, which looks more symmetrical.
const families = [45, 60]; // every multiple, except 0 and 180, as those are in both
const matchWeight = 2; // how many times as likely as other angles
const longWayChance = 0.25; // how often a joint takes the long way round

// How tilt and skew change, for x and y separately.
type DriftOptions = {
	size: { min: number; max: number }; // to either side
	smallBias: number; // 1 makes every size as likely, 2 (squared) or more makes small ones more likely
	levelChance: number; // how often it goes to 0, or stays there, instead of to a random size
	speed: number; // change per ms, on average. Larger changes take longer
	pause: { min: number; max: number }; // between changes (ms). Also gives every screen time to receive the next one
};
const tilting: DriftOptions = {
	size: { min: 100, max: 1000 }, // how late the last arms are (ms). x and y add up in one corner
	smallBias: 2,
	levelChance: 0.2,
	speed: 0.15, // keep well below 0.3, or arms can move backwards while x and y both change
	pause: { min: 4000, max: 6000 },
};
const skewing: DriftOptions = {
	// In spacings per row or column, which is the tangent of the angle. The most is 30 degrees, to match the arms.
	size: { min: 0.05, max: Math.tan(Math.PI / 6) },
	smallBias: 2,
	levelChance: 0.2,
	speed: 0.000009, // from straight to 30 degrees takes about 64 seconds
	pause: { min: 6000, max: 8000 },
};

const armGroup = new paper.Group();

// The same direction, from 0 up to 360.
const normalize = (angle: number) => ((angle % 360) + 360) % 360;

const inFamily = (angle: number, family: number) => angle % family === 0 && angle % 180 !== 0;

// At least the smallest turn away, whichever way round. Targets are where all joints are heading, or resting.
function randomStop(joint: number, targets: number[], minTurn: number) {
	const options = stops.filter((angle) => {
		const clockwise = normalize(angle - targets[joint]);
		return Math.min(clockwise, 360 - clockwise) >= minTurn;
	});
	const others = targets.filter((_, i) => i !== joint);
	const matching = families.filter((family) => others.some((angle) => inFamily(angle, family)));
	const weights = options.map((angle) => {
		if (angle === 180 && joint > 0) return foldWeight; // the base has no segment before it to fold onto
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
const nextMove = (joint: number, targets: number[], now: number, options = { pause, minTurn: 1 }): Move => ({
	from: targets[joint],
	to: turnTowards(targets[joint], randomStop(joint, targets, options.minTurn)),
	start: now + random(options.pause.min, options.pause.max),
	duration: random(duration.min, duration.max),
});

// Sets off every joint from rest: a random one wakes up, and the others follow in their own time. Each takes into
// account where the ones before it are going.
function firstMoves(angles: number[], now: number) {
	const targets = [...angles];
	const firstJoint = Math.floor(Math.random() * angles.length);
	return angles.map((_, joint) => {
		const move = nextMove(joint, targets, now, joint === firstJoint ? wakeUp : undefined);
		targets[joint] = move.to;
		return [move];
	});
}

// From any value to any other, or to 0. For x or y of the tilt or skew.
function nextDrift(from: number, now: number, { size, smallBias, levelChance, speed, pause }: DriftOptions): Move {
	const randomSide = Math.random() < 0.5 ? -1 : 1;
	const side = Math.sign(from) || randomSide; // only changes sides after stopping at 0, to avoid big swings
	const target = side * (size.min + (size.max - size.min) * Math.random() ** smallBias);
	const to = Math.random() < levelChance ? 0 : target;
	const duration = Math.max(Math.abs(to - from) / speed, 1); // not 0 when staying level, as it's divided by
	return { from, to, start: now + random(pause.min, pause.max), duration };
}

const firstDrift = (now: number, options: DriftOptions): Drift => ({
	x: nextDrift(0, now, options),
	y: nextDrift(0, now, options),
});

// Adds the next change of x or y once the last one is done. Otherwise it returns the same object.
function continueDrift(drift: Drift, now: number, options: DriftOptions): Drift {
	const { x, y } = drift;
	if (now >= endOf(x)) return { x: nextDrift(x.to, now, options), y };
	if (now >= endOf(y)) return { x, y: nextDrift(y.to, now, options) };
	return drift;
}

const driftAt = ({ x, y }: Drift, now: number) => ({ x: valueAt(x, now), y: valueAt(y, now) });

// How late an arm is (ms).
function lagAt({ x, y }: paper.Point, tilt: Tilt, view: Box) {
	const along = (size: number, position: number) => {
		const across = clamp(position); // arms outside the screen are as late as those at the edge
		return Math.abs(size) * (size > 0 ? across : 1 - across);
	};
	return along(tilt.x, (x - view.x) / view.width) + along(tilt.y, (y - view.y) / view.height);
}

const nextToss = (now: number) => now + random(tossInterval.min, tossInterval.max);

const endOf = ({ start, duration }: Move) => start + duration;

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

const valueAt = ({ from, to, start, duration }: Move, time: number) =>
	from + (to - from) * ease((time - start) / duration);

// The angle of one joint. Before its first move, it's still where that starts.
const angleAt = (moves: Move[], time: number) =>
	valueAt(
		moves.reduce((current, move) => (move.start <= time ? move : current)),
		time,
	);

// Adds the next move as soon as the last one is done, and drops those that even the latest arm is done with.
// If that leaves every joint at rest, it wakes up again, so the arm never rests for long.
function continueMoves(allMoves: Move[][], joint: number, now: number) {
	const moves = allMoves[joint];
	const last = moves.at(-1)!;
	if (endOf(last) > now) return moves;
	const targets = allMoves.map((queue) => queue.at(-1)!.to);
	const allAtRest = allMoves.flat().every((move) => move.start > now || endOf(move) <= now);
	const all = [...moves, nextMove(joint, targets, now, allAtRest ? wakeUp : undefined)];
	return all.filter((_, i) => i === all.length - 1 || all[i + 1].start > now - 2 * tilting.size.max);
}

// Where the segments start and end: the base, every joint and the tip.
function pointsOf(base: paper.Point, angles: number[], spacing: number) {
	const points = [base];
	let direction = -90; // up, as Paper.js measures angles from the right
	angles.forEach((angle, i) => {
		direction += angle;
		points.push(points[i].add(new paper.Point({ length: segmentLength * spacing, angle: direction })));
	});
	return points;
}

// Lets every joint finish its move, but cancels moves that haven't started. Those about to start
// still go ahead, because other screens may not hear about it in time. So does a joint's only move.
function prepareFlip(scene: Arms, now: number): Arms {
	const moves = scene.moves.map((queue) => queue.filter((move, i) => i === 0 || move.start <= now + pause.min));
	return { ...scene, flipping: true, moves };
}

// Describes the same arm from its other end. Only once every joint of every arm is at rest, so nothing jumps.
function flip({ base, moves, tilt, skew }: Arms, now: number): Arms {
	const angles = moves.map((queue) => queue.at(-1)!.to);
	const tip = pointsOf(new paper.Point(base.x, base.y), angles, 1).at(-1)!;
	// The last segment is now the first, and points the other way. The other joints bend the other way.
	const baseAngle = angles.reduce((sum, angle) => sum + angle, 180);
	const flipped = [
		baseAngle,
		...angles
			.slice(1)
			.reverse()
			.map((angle) => -angle),
	];
	// The arm that is now nearest to the middle becomes the middle one, which the grid skews around.
	const middle = placeOf(Math.round(-tip.x), Math.round(-tip.y), { x: tip.x, y: tip.y }, driftAt(skew, now));
	return {
		pattern: "arms",
		base: middle,
		moves: firstMoves(flipped, now),
		tilt,
		skew,
		flipping: false,
		nextToss: nextToss(now),
	};
}

// Where the base of an arm is, in spacings from the middle of the screen. The middle arm is column 0, row 0, so it
// stays where it is whatever the skew.
const placeOf = (column: number, row: number, offset: Offset, skew: Skew): Offset => ({
	x: offset.x + column + row * skew.x,
	y: offset.y + row + column * skew.y,
});

// The base of every arm. Includes arms that start outside the screen but can reach into it. The grid has no end,
// so it still fills the screen however far it's skewed.
function gridOf({ x, y, width, height }: Box, spacing: number, offset: Offset, skew: Skew) {
	const middle = new paper.Point(x + width / 2, y + height / 2);
	const furthestX = width / 2 / spacing + reach;
	const furthestY = height / 2 / spacing + reach;
	// Skewed columns bring in rows from further up or down.
	const extra = Math.abs(skew.y) * (furthestX + Math.abs(offset.x));
	const lastRow = Math.ceil((furthestY + Math.abs(offset.y) + extra) / (1 - Math.abs(skew.x * skew.y)));
	const bases: paper.Point[] = [];
	for (let row = -lastRow; row <= lastRow; row++) {
		const start = offset.x + row * skew.x; // of column 0
		for (let column = Math.ceil(-furthestX - start); column <= furthestX - start; column++) {
			const place = placeOf(column, row, offset, skew);
			if (Math.abs(place.y) <= furthestY)
				bases.push(middle.add(new paper.Point(place.x, place.y).multiply(spacing)));
		}
	}
	return bases;
}

const armOf = (base: paper.Point, angles: number[], spacing: number, color: paper.Color) =>
	new paper.Path({
		segments: pointsOf(base, angles, spacing),
		strokeColor: color,
		strokeWidth: thickness * spacing,
		strokeCap: "round",
		strokeJoin: "round",
	});

export const arms: Pattern<Arms> = {
	name: "arms",
	items: armGroup,

	next(current, now) {
		if (!current) {
			// Starts folded up in the middle, so it looks like one short arm pointing up.
			const folded = Array.from({ length: segmentCount }, (_, joint) => (joint === 0 ? 0 : 180));
			return {
				pattern: "arms",
				base: { x: 0, y: 0 },
				moves: firstMoves(folded, now),
				tilt: firstDrift(now, tilting),
				skew: firstDrift(now, skewing),
				flipping: false,
				nextToss: nextToss(now),
			};
		}
		const tilt = continueDrift(current.tilt, now, tilting);
		const skew = continueDrift(current.skew, now, skewing);
		if (tilt !== current.tilt || skew !== current.skew) return { ...current, tilt, skew };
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
		const moves = current.moves.map((_, joint) => continueMoves(current.moves, joint, now));
		return moves.some((queue, joint) => queue !== current.moves[joint]) ? { ...current, moves } : null;
	},

	draw(scene, now, view) {
		const { base: offset, moves } = scene;
		const { lighter, darker } = lighterAndDarker(hue);
		background.fillColor = new paper.Color(darker);

		const color = new paper.Color(lighter);
		const tilt = driftAt(scene.tilt, now);
		armGroup.removeChildren();
		armGroup.addChildren(
			gridOf(view, gridSize, offset, driftAt(scene.skew, now)).map((base) => {
				const time = now - lagAt(base, tilt, view);
				return armOf(
					base,
					moves.map((queue) => angleAt(queue, time)),
					gridSize,
					color,
				);
			}),
		);
	},
};
