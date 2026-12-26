// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
// The grid slowly tilts in time: arms run later towards one side. Across and down each drift between being
// level, with arms in sync, and random tilts.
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
// How far bases are from their place in the grid, in spacings. Changes with every flip.
type Offset = { x: number; y: number };
// How late the last arms are (ms). Positive is towards the right or bottom edge, negative towards the left or
// top, and 0 is level. Arms at the opposite edge are on time. Arms only ever run late, as moves aren't known
// in advance.
type Tilt = { x: number; y: number };
type Arms = {
	pattern: "arms";
	base: Offset;
	// For each joint, starting at the base: its moves in order, from what the latest arm still has to do up to
	// what comes next. The same for every arm.
	moves: Move[][];
	tilt: { x: Move; y: Move }; // the current or next change of each, independent of each other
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
// Before one random joint sets off again after a flip (ms). A move that reaches a screen slightly late barely
// shows, because it starts gently.
const flipPause = { min: 100, max: 400 };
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

// How late the last arms are when tilted (ms), for x and y separately. They add up in one corner.
const tiltSize = { min: 600, max: 1600 };
const levelChance = 0.4; // how often x or y goes to level, or stays there, instead of to a random tilt
// How much later the last arms get per ms, on average over a change. Larger changes take longer.
// Keep well below 0.3, or arms can move backwards while x and y both change.
const tiltSpeed = 0.15;
// Between changes (ms). Also gives every screen time to receive the next one.
const tiltPause = { min: 4000, max: 12_000 };

const armGroup = new paper.Group();

// The same direction, from 0 up to 360.
const normalize = (angle: number) => ((angle % 360) + 360) % 360;

const inFamily = (angle: number, family: number) => angle % family === 0 && angle % 180 !== 0;

// Always a different direction than the current one. Targets are where all joints are heading, or resting.
function randomStop(joint: number, targets: number[]) {
	const current = normalize(targets[joint]);
	const options = stops.filter((angle) => angle !== current);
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

const nextMove = (joint: number, targets: number[], now: number, wait = pause): Move => ({
	from: targets[joint],
	to: turnTowards(targets[joint], randomStop(joint, targets)),
	start: now + random(wait.min, wait.max),
	duration: random(duration.min, duration.max),
});

// Sets off every joint from rest. Each takes into account where the ones before it are going.
function firstMoves(angles: number[], now: number, hurriedJoint?: number) {
	const targets = [...angles];
	return angles.map((_, joint) => {
		const move = nextMove(joint, targets, now, joint === hurriedJoint ? flipPause : pause);
		targets[joint] = move.to;
		return [move];
	});
}

// From any tilt to any other, or to level. For x or y.
function nextTilt(from: number, now: number): Move {
	const size = random(tiltSize.min, tiltSize.max) * (Math.random() < 0.5 ? -1 : 1);
	const to = Math.random() < levelChance ? 0 : size;
	const duration = Math.max(Math.abs(to - from) / tiltSpeed, 1); // not 0 when staying level, as it's divided by
	return { from, to, start: now + random(tiltPause.min, tiltPause.max), duration };
}

const tiltAt = ({ tilt }: Arms, now: number): Tilt => ({ x: valueAt(tilt.x, now), y: valueAt(tilt.y, now) });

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
	valueAt(moves.reduce((current, move) => (move.start <= time ? move : current)), time);

// Adds the next move as soon as the last one is done, and drops those that even the latest arm is done with.
function continueMoves(allMoves: Move[][], joint: number, now: number) {
	const moves = allMoves[joint];
	const last = moves.at(-1)!;
	if (endOf(last) > now) return moves;
	const targets = allMoves.map((queue) => queue.at(-1)!.to);
	const all = [...moves, nextMove(joint, targets, now)];
	return all.filter((_, i) => i === all.length - 1 || all[i + 1].start > now - 2 * tiltSize.max);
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
// One random joint sets off almost immediately, and the others follow in their own time.
function flip({ base, moves, tilt }: Arms, now: number): Arms {
	const angles = moves.map((queue) => queue.at(-1)!.to);
	const tip = pointsOf(new paper.Point(base.x, base.y), angles, 1).at(-1)!;
	// The last segment is now the first, and points the other way. The other joints bend the other way.
	const baseAngle = angles.reduce((sum, angle) => sum + angle, 180);
	const flipped = [baseAngle, ...angles.slice(1).reverse().map((angle) => -angle)];
	const firstJoint = Math.floor(Math.random() * flipped.length);
	return {
		pattern: "arms",
		base: { x: tip.x, y: tip.y },
		moves: firstMoves(flipped, now, firstJoint),
		tilt,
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
			// Starts folded up in the middle, so it looks like one short arm pointing up.
			const folded = Array.from({ length: segmentCount }, (_, joint) => (joint === 0 ? 0 : 180));
			return {
				pattern: "arms",
				base: { x: 0, y: 0 },
				moves: firstMoves(folded, now),
				tilt: { x: nextTilt(0, now), y: nextTilt(0, now) },
				flipping: false,
				nextToss: nextToss(now),
			};
		}
		const { x, y } = current.tilt;
		if (now >= endOf(x)) return { ...current, tilt: { x: nextTilt(x.to, now), y } };
		if (now >= endOf(y)) return { ...current, tilt: { x, y: nextTilt(y.to, now) } };
		if (current.flipping) {
			const { x, y } = tiltAt(current, now);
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
		const tilt = tiltAt(scene, now);
		armGroup.removeChildren();
		armGroup.addChildren(
			gridOf(view, gridSize, offset).map((base) => {
				const time = now - lagAt(base, tilt, view);
				return armOf(base, moves.map((queue) => angleAt(queue, time)), gridSize, color);
			}),
		);
	},
};
