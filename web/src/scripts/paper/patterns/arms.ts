// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
// Now and then they flip: the tip stays where it is and becomes the base, and the old base comes loose.
// Every screen shows its own grid around its own middle, instead of a part of the big picture.
import paper from "paper";
import { lighterAndDarker, random } from "../../color";
import { background, hue, type Box, type Pattern } from "../canvas";

// One joint turning from one angle to another. Angles are in degrees clockwise, relative to the
// segment before it: 0 is straight on and 180 is folded back. For the base, 0 is up.
// They can go past 360, for turning further round.
type Move = {
	from: number;
	to: number;
	start: number; // in server time (ms). Until then the joint pauses
	duration: number; // ms
};
// How far bases are from their place in the grid, in spacings. Changes with every flip.
type Offset = { x: number; y: number };
type Arms = {
	pattern: "arms";
	base: Offset;
	moves: Move[]; // the current one of each joint, starting at the base. The same for every arm
	flipping: boolean; // waiting for every joint to come to rest, to flip then
	nextToss: number; // when to toss a coin for the next flip, in server time (ms)
};

// Between arms, in CSS pixels. Fixed up to the size of a phone. On larger screens it grows, but slower than
// the screen, so those mostly show more arms instead of bigger ones.
const minSpacing = 130;
const phoneLength = 800; // the longer side of the screen
const growth = 0.5; // 0 never grows, 1 grows as fast as the screen
// Fractions of the spacing, so arms keep their proportions at any size.
const segmentCount = 3; // add one to get another joint
const segmentLength = 0.5; // the same for all, so an arm still looks the same after flipping
const thickness = 0.18;
const reach = segmentCount * segmentLength + thickness / 2; // of a straight arm

// Random for every move (ms). The shortest pause also gives every screen time to receive the move.
const pause = { min: 500, max: 4000 };
const duration = { min: 2000, max: 9000 };
const tossInterval = { min: 4000, max: 10_000 }; // between coin tosses for flipping
const flipChance = 0.5; // at every toss
// Where joints can stop: every multiple of 45, 60 and 90 degrees.
const stops = Array.from({ length: 360 }, (_, angle) => angle).filter((angle) => angle % 45 === 0 || angle % 60 === 0);
const foldChance = 0.4; // how often a joint folds its segment back onto the one before it
const longWayChance = 0.25; // how often a joint takes the long way round

const armGroup = new paper.Group();

// The same direction, from 0 up to 360.
const normalize = (angle: number) => ((angle % 360) + 360) % 360;

// Always a different direction than the current one.
function randomStop(joint: number, current: number) {
	// The base has no segment before it to fold onto.
	if (joint > 0 && current !== 180 && Math.random() < foldChance) return 180;
	const options = stops.filter((angle) => angle !== current);
	return options[Math.floor(Math.random() * options.length)];
}

// The same direction as the target, but counted on from the current angle.
function turnTowards(from: number, target: number) {
	const clockwise = normalize(target - from);
	const counterclockwise = clockwise - 360;
	const [short, long] = clockwise <= 180 ? [clockwise, counterclockwise] : [counterclockwise, clockwise];
	return from + (Math.random() < longWayChance ? long : short);
}

const nextMove = (joint: number, from: number, now: number): Move => ({
	from,
	to: turnTowards(from, randomStop(joint, normalize(from))),
	start: now + random(pause.min, pause.max),
	duration: random(duration.min, duration.max),
});

function spacingFor({ width, height }: Box) {
	const extraLength = Math.max(width, height) / phoneLength - 1; // 1 is twice as long as a phone
	return minSpacing * (1 + growth * Math.max(extraLength, 0));
}

const nextToss = (now: number) => now + random(tossInterval.min, tossInterval.max);

const isDone = ({ start, duration }: Move, now: number) => now >= start + duration;

// Starts and stops gently. Goes from 0 to 1, like its input.
const ease = (progress: number) => (1 - Math.cos(progress * Math.PI)) / 2;

function angleAt({ from, to, start, duration }: Move, now: number) {
	const progress = Math.min(Math.max((now - start) / duration, 0), 1);
	return from + (to - from) * ease(progress);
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
// still go ahead, because other screens may not hear about it in time.
const prepareFlip = (scene: Arms, now: number): Arms => ({
	...scene,
	flipping: true,
	moves: scene.moves.map((move) =>
		move.start > now + pause.min ? { from: move.from, to: move.from, start: now, duration: 1 } : move,
	),
});

// Describes the same arm from its other end. Only once every joint is at rest, so nothing jumps.
function flip({ base, moves }: Arms, now: number): Arms {
	const angles = moves.map((move) => move.to);
	const tip = pointsOf(new paper.Point(base.x, base.y), angles, 1).at(-1)!;
	// The last segment is now the first, and points the other way. The other joints bend the other way.
	const baseAngle = angles.reduce((sum, angle) => sum + angle, 180);
	const flipped = [baseAngle, ...angles.slice(1).reverse().map((angle) => -angle)];
	return {
		pattern: "arms",
		base: { x: tip.x, y: tip.y },
		moves: flipped.map((angle, joint) => nextMove(joint, angle, now)),
		flipping: false,
		nextToss: nextToss(now),
	};
}

// Positions along one side of the screen, evenly spread. At offset 0, one is exactly in the middle.
// Includes arms that start outside the screen but can reach into it. The grid has no end, so it
// still fills the screen however far flips have moved it.
function positionsAlong(start: number, length: number, spacing: number, offset: number) {
	const middle = start + length / 2;
	const furthest = length / 2 / spacing + reach;
	const first = Math.ceil(-furthest - offset);
	const last = Math.floor(furthest - offset);
	return Array.from({ length: last - first + 1 }, (_, i) => middle + (first + i + offset) * spacing);
}

// The base of every arm.
function gridOf({ x, y, width, height }: Box, spacing: number, offset: Offset) {
	const columns = positionsAlong(x, width, spacing, offset.x);
	const rows = positionsAlong(y, height, spacing, offset.y);
	return rows.flatMap((row) => columns.map((column) => new paper.Point(column, row)));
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
			// Starts straight up, in the middle.
			const moves = Array.from({ length: segmentCount }, (_, joint) => nextMove(joint, 0, now));
			return { pattern: "arms", base: { x: 0, y: 0 }, moves, flipping: false, nextToss: nextToss(now) };
		}
		const { moves, flipping } = current;
		if (flipping) return moves.every((move) => isDone(move, now)) ? flip(current, now) : null;
		if (now >= current.nextToss) {
			return Math.random() < flipChance ? prepareFlip(current, now) : { ...current, nextToss: nextToss(now) };
		}
		// Each joint gets its next move as soon as its current one is done. The others carry on.
		if (!moves.some((move) => isDone(move, now))) return null;
		return {
			...current,
			moves: moves.map((move, joint) => (isDone(move, now) ? nextMove(joint, move.to, now) : move)),
		};
	},

	draw({ base: offset, moves }, now, view) {
		const { lighter, darker } = lighterAndDarker(hue);
		background.fillColor = new paper.Color(darker);

		const color = new paper.Color(lighter);
		const angles = moves.map((move) => angleAt(move, now));
		// Follows from the view, so the grid adapts when the screen changes size.
		const spacing = spacingFor(view);
		armGroup.removeChildren();
		armGroup.addChildren(gridOf(view, spacing, offset).map((base) => armOf(base, angles, spacing, color)));
	},
};
