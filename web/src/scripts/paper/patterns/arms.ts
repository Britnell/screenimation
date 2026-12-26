// A grid of mechanical arms that fills the screen. Each arm is a chain of segments that can turn all the way
// round at every joint. Every joint moves and pauses in its own time, but all arms do the same.
// Sometimes the grid tilts in time: arms on one side run a little ahead, and those on the other side behind.
// Now and then they flip: the tip stays where it is and becomes the base, and the old base comes loose.
// Every screen shows its own grid around its own middle, instead of a part of the big picture.
import paper from "paper";
import { lighterAndDarker, random } from "../../color";
import { background, hue, type Box, type Pattern } from "../canvas";

// One value going from one number to another, mostly the angle of a joint. Angles are in degrees
// clockwise, relative to the segment before it: 0 is straight on and 180 is folded back. For the base,
// 0 is up. They can go past 360, for turning further round.
type Move = {
	from: number;
	to: number;
	start: number; // in server time (ms). Until then it pauses
	duration: number; // ms
};
// How far bases are from their place in the grid, in spacings. Changes with every flip.
type Offset = { x: number; y: number };
// How far arms at the right and bottom edge of the screen are ahead (ms). Negative is behind. The opposite
// edges are the other way round, and the middle is always on time.
type Tilt = { x: Move; y: Move };
type Arms = {
	pattern: "arms";
	base: Offset;
	// For each joint, starting at the base: its moves in order, from what the last arm still has to do up to
	// what the first arm is about to do. The same for every arm.
	moves: Move[][];
	tilt: Tilt;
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
// Before one random joint sets off again after a flip (ms). A move that reaches a screen slightly late barely
// shows, because it starts gently.
const flipPause = { min: 100, max: 400 };
const duration = { min: 2000, max: 9000 };
const tossInterval = { min: 4000, max: 10_000 }; // between coin tosses for flipping
const flipChance = 0.5; // at every toss
// Where joints can stop: every multiple of 45, 60 and 90 degrees.
const stops = Array.from({ length: 360 }, (_, angle) => angle).filter((angle) => angle % 45 === 0 || angle % 60 === 0);
const foldChance = 0.4; // how often a joint folds its segment back onto the one before it
const longWayChance = 0.25; // how often a joint takes the long way round

// The furthest any arm gets ahead or behind (ms).
const maxLead = 1200;
const tiltSize = { min: 300, max: 800 }; // at the edge of the screen (ms)
const tiltDuration = 6000; // of changing from one tilt to the next (ms)
// How long it stays level, with all arms the same, and how long tilted (ms). Also gives every screen time
// to receive the next change.
const levelPause = { min: 5000, max: 20_000 };
const tiltPause = { min: 2000, max: 8000 };
const bothWaysChance = 0.2; // how often it tilts in both x and y, instead of just one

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

const nextMove = (joint: number, from: number, after: number, wait = pause): Move => ({
	from,
	to: turnTowards(from, randomStop(joint, normalize(from))),
	start: after + random(wait.min, wait.max),
	duration: random(duration.min, duration.max),
});

// Always goes back to level before tilting another way.
function nextTilt(current: Tilt | null, now: number): Tilt {
	const from = { x: current?.x.to ?? 0, y: current?.y.to ?? 0 };
	const to = { x: 0, y: 0 };
	const isLevel = from.x === 0 && from.y === 0;
	if (isLevel) {
		const size = () => random(tiltSize.min, tiltSize.max) * (Math.random() < 0.5 ? -1 : 1);
		const both = Math.random() < bothWaysChance;
		const alongX = Math.random() < 0.5;
		if (both || alongX) to.x = size();
		if (both || !alongX) to.y = size();
	}
	const wait = isLevel ? levelPause : tiltPause;
	const timing = { start: now + random(wait.min, wait.max), duration: tiltDuration };
	return { x: { from: from.x, to: to.x, ...timing }, y: { from: from.y, to: to.y, ...timing } };
}

// How far an arm is ahead (ms), in a straight line through the middle of the screen.
function leadAt({ x, y }: paper.Point, tilt: Offset, view: Box) {
	const acrossX = (x - view.x) / (view.width / 2) - 1; // -1 at the left edge, 1 at the right
	const acrossY = (y - view.y) / (view.height / 2) - 1;
	const lead = tilt.x * acrossX + tilt.y * acrossY;
	return Math.min(Math.max(lead, -maxLead), maxLead);
}

function spacingFor({ width, height }: Box) {
	const extraLength = Math.max(width, height) / phoneLength - 1; // 1 is twice as long as a phone
	return minSpacing * (1 + growth * Math.max(extraLength, 0));
}

const nextToss = (now: number) => now + random(tossInterval.min, tossInterval.max);

const endOf = ({ start, duration }: Move) => start + duration;

// Starts and stops gently. Goes from 0 to 1, like its input.
const ease = (progress: number) => (1 - Math.cos(progress * Math.PI)) / 2;

function valueAt({ from, to, start, duration }: Move, now: number) {
	const progress = Math.min(Math.max((now - start) / duration, 0), 1);
	return from + (to - from) * ease(progress);
}

// The angle of one joint. Before its first move, it's still where that starts.
const angleAt = (moves: Move[], time: number) =>
	valueAt(moves.reduce((current, move) => (move.start <= time ? move : current)), time);

// Adds the next move as soon as the arm that is furthest ahead could need it, and drops those that
// even the last arm is done with.
function continueMoves(moves: Move[], joint: number, now: number) {
	const last = moves.at(-1)!;
	const first = now + maxLead;
	if (endOf(last) > first) return moves;
	const all = [...moves, nextMove(joint, last.to, first)];
	return all.filter((_, i) => i === all.length - 1 || all[i + 1].start > now - maxLead);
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

// Flips only happen while the grid is level. All arms then come to rest at the same time, so none has to
// wait for the others. Not just before a tilt, because other screens may not hear in time that it's postponed.
const canFlip = ({ tilt: { x, y } }: Arms, now: number) =>
	x.from === 0 && y.from === 0 && x.start > now + pause.min;

// Lets every joint finish its move, but cancels moves that haven't started. Those about to start
// still go ahead, because other screens may not hear about it in time. The next tilt waits for the flip.
function prepareFlip(scene: Arms, now: number): Arms {
	const moves = scene.moves.map((queue) => {
		const kept = queue.filter((move) => move.start <= now + pause.min);
		const { from } = queue[0];
		return kept.length ? kept : [{ from, to: from, start: 0, duration: 1 }];
	});
	const atRest = Math.max(...moves.map((queue) => endOf(queue.at(-1)!)));
	const { x, y } = scene.tilt;
	const start = Math.max(x.start, atRest);
	return { ...scene, flipping: true, moves, tilt: { x: { ...x, start }, y: { ...y, start } } };
}

// Describes the same arm from its other end. Only once every joint is at rest, so nothing jumps.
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
		moves: flipped.map((angle, joint) => [
			joint === firstJoint ? nextMove(joint, angle, now, flipPause) : nextMove(joint, angle, now + maxLead),
		]),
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
			const moves = Array.from({ length: segmentCount }, (_, joint) => [
				nextMove(joint, joint === 0 ? 0 : 180, now + maxLead),
			]);
			return {
				pattern: "arms",
				base: { x: 0, y: 0 },
				moves,
				tilt: nextTilt(null, now),
				flipping: false,
				nextToss: nextToss(now),
			};
		}
		if (now >= endOf(current.tilt.x)) return { ...current, tilt: nextTilt(current.tilt, now) };
		if (current.flipping) {
			const allAtRest = current.moves.every((queue) => endOf(queue.at(-1)!) <= now);
			return allAtRest ? flip(current, now) : null;
		}
		if (now >= current.nextToss && canFlip(current, now)) {
			return Math.random() < flipChance ? prepareFlip(current, now) : { ...current, nextToss: nextToss(now) };
		}
		// Each joint continues in its own time. The others carry on.
		const moves = current.moves.map((queue, joint) => continueMoves(queue, joint, now));
		return moves.some((queue, joint) => queue !== current.moves[joint]) ? { ...current, moves } : null;
	},

	draw({ base: offset, moves, tilt }, now, view) {
		const { lighter, darker } = lighterAndDarker(hue);
		background.fillColor = new paper.Color(darker);

		const color = new paper.Color(lighter);
		const tiltNow = { x: valueAt(tilt.x, now), y: valueAt(tilt.y, now) };
		// Follows from the view, so the grid adapts when the screen changes size.
		const spacing = spacingFor(view);
		armGroup.removeChildren();
		armGroup.addChildren(
			gridOf(view, spacing, offset).map((base) => {
				const time = now + leadAt(base, tiltNow, view);
				return armOf(base, moves.map((queue) => angleAt(queue, time)), spacing, color);
			}),
		);
	},
};
