// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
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
type Arms = {
	pattern: "arms";
	moves: Move[]; // the current one of each joint, starting at the base. The same for every arm
};

// How many arms fit along the longer side of the screen. The shorter side gets as many as fill it at the
// same spacing. Odd, so the outer ones aren't cut in half by the edge.
const armsAlongLongSide = 5;
// Fractions of the spacing between arms, so the grid looks the same at any size.
const segmentLengths = [0.5, 0.5, 0.5]; // from the base to the tip. Add one to get another joint
const thickness = 0.18;
const reach = segmentLengths.reduce((sum, length) => sum + length, thickness / 2); // of a straight arm

// Random for every move (ms). The shortest pause also gives every screen time to receive the move.
const pause = { min: 500, max: 4000 };
const duration = { min: 2000, max: 9000 };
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

const isDone = ({ start, duration }: Move, now: number) => now >= start + duration;

// Starts and stops gently. Goes from 0 to 1, like its input.
const ease = (progress: number) => (1 - Math.cos(progress * Math.PI)) / 2;

function angleAt({ from, to, start, duration }: Move, now: number) {
	const progress = Math.min(Math.max((now - start) / duration, 0), 1);
	return from + (to - from) * ease(progress);
}

// Positions along one side of the screen, evenly spread around its middle, with one exactly there.
// Includes arms that start outside the screen but can reach into it.
function positionsAlong(start: number, length: number, spacing: number) {
	const middle = start + length / 2;
	const perSide = Math.floor(length / 2 / spacing + reach);
	return Array.from({ length: perSide * 2 + 1 }, (_, i) => middle + (i - perSide) * spacing);
}

// The base of every arm.
function gridOf({ x, y, width, height }: Box, spacing: number) {
	const columns = positionsAlong(x, width, spacing);
	return positionsAlong(y, height, spacing).flatMap((row) => columns.map((column) => new paper.Point(column, row)));
}

// The angles are those of each joint.
function armOf(base: paper.Point, angles: number[], spacing: number, color: paper.Color) {
	const points = [base];
	let direction = -90; // up, as Paper.js measures angles from the right
	angles.forEach((angle, i) => {
		direction += angle;
		const segment = new paper.Point({ length: segmentLengths[i] * spacing, angle: direction });
		points.push(points[i].add(segment));
	});
	return new paper.Path({
		segments: points,
		strokeColor: color,
		strokeWidth: thickness * spacing,
		strokeCap: "round",
		strokeJoin: "round",
	});
}

export const arms: Pattern<Arms> = {
	name: "arms",
	items: armGroup,

	// Each joint gets its next move as soon as its current one is done. The others carry on.
	next(current, now) {
		// Starts straight up.
		if (!current) return { pattern: "arms", moves: segmentLengths.map((_, joint) => nextMove(joint, 0, now)) };
		if (!current.moves.some((move) => isDone(move, now))) return null;
		const moves = current.moves.map((move, joint) => (isDone(move, now) ? nextMove(joint, move.to, now) : move));
		return { pattern: "arms", moves };
	},

	draw({ moves }, now, view) {
		const { lighter, darker } = lighterAndDarker(hue);
		background.fillColor = new paper.Color(darker);

		const color = new paper.Color(lighter);
		const angles = moves.map((move) => angleAt(move, now));
		// Follows from the view, so the grid adapts when the screen changes size.
		const spacing = Math.max(view.width, view.height) / armsAlongLongSide;
		armGroup.removeChildren();
		armGroup.addChildren(gridOf(view, spacing).map((base) => armOf(base, angles, spacing, color)));
	},
};
