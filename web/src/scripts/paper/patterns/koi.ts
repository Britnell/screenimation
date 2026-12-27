// A pond seen from above, spanning all screens. Large koi swim slowly from one screen to the next, under lily pads
// that drift with the current. Bodies bend along the path they swim, and tails sway in step with their speed.
// Fish mostly travel to the screen that hasn't had a visitor for the longest. Now and then two of them swim side by
// side, or circle around each other.
// Every path is a row of points that a smooth curve (a B-spline) passes close to. The master adds one point to each
// path every few seconds, ahead of time. That never changes the curve that's already being swum.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
type Fish = {
	id: number;
	look: number; // decides the variety and its markings, from 0 to 1
	length: number; // nose to the end of the body, without the tail fin, in CSS pixels
	path: Point[]; // absolute, one for every step. All fish have the same number
	travelled: number; // up to the first point of the path, in CSS pixels. Keeps the tail in step
	goal: Point & { steps: number }; // where it's heading, and how long it keeps trying
	leaving: boolean; // swims out of sight, when there are too many fish
};
// Two fish doing something together.
type Meeting = {
	kind: "together" | "circle";
	fish: [number, number];
	steps: number; // left. Negative while everyone goes their own way
	center: Point; // of the circle
	side: number; // 1 or -1: which side to swim on, or which way round
};
type Pad = {
	x: number; // where it was at the start of the pond, before drifting
	y: number;
	radius: number;
	angle: number;
	spin: number; // radians per second
	flower: boolean;
	born: number; // in server time (ms)
};
// Left where a fish turns.
type Ripple = Point & { start: number; size: number };
type Koi = {
	pattern: "koi";
	start: number; // of the pond, in server time (ms)
	firstStep: number; // steps before the first point of every path
	fish: Fish[];
	nextId: number;
	meeting: Meeting;
	visited: Record<string, number>; // for each screen, the step of its last visitor
	current: Point; // pixels per second
	pads: Pad[];
	ripples: Ripple[];
};

const step = 2200; // time between two points of a path (ms)
const lead = 1200; // how long before it's needed a point is added (ms)
const fishLength = { min: 230, max: 320 };
const stride = { min: 78, max: 112 }; // per step, so about 35 to 50 pixels per second
const maxTurn = 0.6; // per step (radians)
const maxTurnChange = 0.34; // per step, so they ease into a turn
const history = 10; // points kept behind each fish, enough for the longest body at the slowest speed
const arrival = 150; // close enough to a goal (px)
const patience = 3; // steps that a screen can be empty before a fish is sent there
const meetingSteps = { together: 14, circle: 20, apart: 5 };
const circleRadius = 145;

const maxPads = 40;
const padRadius = { min: 34, max: 76 };
const padGrowth = 5000; // ms
const currentSpeed = 5; // pixels per second

const rippleTime = 11_000; // ms
const rippleSpeed = 26; // pixels per second

const surface = createSurface();

const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const angleBetween = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
// The shortest way round, from -PI to PI.
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];
const round = ({ x, y }: Point) => ({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });

// ---- Choosing, on the master

const isInside = ({ x, y }: Point, box: Box, margin = 0) =>
	x > box.x - margin && x < box.x + box.width + margin && y > box.y - margin && y < box.y + box.height + margin;

const isNearScreens = (point: Point, margin: number) =>
	layout.screens.some((screen) => isInside(point, screen, margin));

const phoneArea = 390 * 780;
// Relative to one phone, as larger screens need more to look equally full.
const totalArea = () => layout.screens.reduce((sum, { width, height }) => sum + width * height, 0) / phoneArea;
const wantedFish = () => Math.round(clamp(1 + totalArea() * 1.6, 2, 8));
const wantedPads = () => Math.round(clamp(totalArea() * 4.2, 4, maxPads));

const pointOn = ({ x, y, width, height }: Box): Point => ({
	x: x + width * random(0.2, 0.8),
	y: y + height * random(0.15, 0.85),
});

// The screen that nobody visited for the longest, unless another fish is already on its way.
function nextGoal(scene: Koi, from: Point, id: number) {
	const goals = scene.fish.filter((fish) => fish.id !== id).map((fish) => fish.goal);
	const waited = layout.screens.map((screen) => {
		const taken = goals.filter((goal) => isInside(goal, screen)).length;
		const here = isInside(from, screen) ? 6 : 0;
		const phones = Math.max((screen.width * screen.height) / phoneArea, 1); // larger screens can have more
		return scene.firstStep - (scene.visited[screen.id] ?? 0) - (taken * 8 + here) / phones + random(0, 5);
	});
	const screen = layout.screens[waited.indexOf(Math.max(...waited))];
	// Not too close, or it would have to turn around on the spot.
	const options = Array.from({ length: 6 }, () => pointOn(screen));
	const point = options.reduce((best, option) => (distance(option, from) > distance(best, from) ? option : best));
	return { ...round(point), steps: 16 };
}

// A new fish starts just out of sight, with its nose at the edge of a screen, and swims in.
function newFish(scene: Koi, points: number): Fish {
	const length = Math.round(random(fishLength.min, fishLength.max));
	let nose = { x: 0, y: 0 };
	let heading = 0;
	for (let attempt = 0; attempt < 40; attempt++) {
		const screen = pick(layout.screens);
		const target = pointOn(screen);
		heading = random(-Math.PI, Math.PI);
		// Back out of the screen.
		nose = { ...target };
		while (isInside(nose, screen, 5)) {
			nose.x -= Math.cos(heading) * 10;
			nose.y -= Math.sin(heading) * 10;
		}
		const middle = { x: nose.x - (Math.cos(heading) * length) / 2, y: nose.y - (Math.sin(heading) * length) / 2 };
		const isHidden = !isNearScreens(middle, 40);
		const isAlone = scene.fish.every((fish) => distance(fish.path[fish.path.length - 1], nose) > 260);
		if (isHidden && isAlone) break;
	}
	// Three points ahead of it are already known, like for the others.
	const path = Array.from({ length: points }, (_, i) => {
		const ahead = (i - (points - 3)) * stride.min;
		return round({ x: nose.x + Math.cos(heading) * ahead, y: nose.y + Math.sin(heading) * ahead });
	});
	const end = path[path.length - 1];
	const goal = { ...round({ x: end.x + Math.cos(heading) * 200, y: end.y + Math.sin(heading) * 200 }), steps: 3 };
	return { id: scene.nextId, look: Math.random(), length, path, travelled: 0, goal, leaving: false };
}

// Where two fish that meet would like to go next, and how fast.
function meetingGoal({ meeting, fish: all }: Koi, fish: Fish) {
	const place = meeting.fish.indexOf(fish.id);
	if (place === -1 || meeting.steps <= 0) return null;
	const other = all.find(({ id }) => id === meeting.fish[1 - place]);
	if (!other) return null;
	const end = fish.path[fish.path.length - 1];
	const [before, last] = other.path.slice(-2);
	if (meeting.kind === "together") {
		if (place === 0) return null; // the first one leads
		const heading = angleBetween(before, last);
		const gap = (fish.length + other.length) * 0.27;
		const beside = {
			x: last.x + Math.cos(heading) * 190 - Math.sin(heading) * gap * meeting.side,
			y: last.y + Math.sin(heading) * 190 + Math.cos(heading) * gap * meeting.side,
		};
		// Hurries when it's behind, and waits when it's ahead.
		const behind = (last.x - end.x) * Math.cos(heading) + (last.y - end.y) * Math.sin(heading);
		return { ...beside, pace: clamp(1 + (behind - 25) / 220, 0.75, 1.3) };
	}
	// On opposite sides of the circle.
	const angle = angleBetween(meeting.center, end);
	const ahead = angle + meeting.side * 0.85;
	const lag = wrap(angleBetween(meeting.center, last) + Math.PI - angle) * meeting.side;
	const isClose = distance(end, meeting.center) < circleRadius * 2.2;
	return {
		x: meeting.center.x + Math.cos(ahead) * circleRadius,
		y: meeting.center.y + Math.sin(ahead) * circleRadius,
		pace: isClose ? clamp(0.95 + lag * 0.5, 0.65, 1.35) : 1.1,
	};
}

// How bad a turn would be if it kept turning a little longer: swimming out of sight, or over another fish.
function crowding(scene: Koi, fish: Fish, end: Point, heading: number, turn: number) {
	const isMeeting = scene.meeting.steps > 0 && scene.meeting.fish.includes(fish.id);
	let cost = 0;
	for (const other of scene.fish) {
		if (other.id === fish.id || (isMeeting && scene.meeting.fish.includes(other.id))) continue;
		const room = (fish.length + other.length) * 0.36;
		let { x, y } = end;
		let direction = heading;
		for (let ahead = 0; ahead < 3; ahead++) {
			direction += turn * (ahead ? 0.6 : 1);
			x += Math.cos(direction) * 95;
			y += Math.sin(direction) * 95;
			if (!isNearScreens({ x, y }, -20)) cost += 0.3;
			// Its whole body, from where it's going to its tail.
			for (const place of other.path.slice(-5)) {
				const gap = distance(place, { x, y });
				if (gap < room) cost += (1 - gap / room) * 1;
			}
		}
	}
	return cost;
}

// Turns gradually towards its goal, and away from fish that come too close.
function nextPoint(scene: Koi, fish: Fish) {
	const [a, b, end] = fish.path.slice(-3);
	const heading = angleBetween(b, end);
	const lastTurn = wrap(heading - angleBetween(a, b));
	const meeting = meetingGoal(scene, fish);
	const target = meeting ?? fish.goal;
	const wish = clamp(wrap(angleBetween(end, target) - heading), -maxTurn, maxTurn);
	const change = meeting ? maxTurnChange * 1.5 : maxTurnChange;
	const limit = meeting ? maxTurn * 1.3 : maxTurn;
	// Of all the turns it can make, the one that's closest to its wish and leaves the most room for others.
	let turn = 0;
	let lowest = Infinity;
	for (let i = -4; i <= 4; i++) {
		const option = clamp(lastTurn + (i / 4) * change, -limit, limit);
		const cost = Math.abs(option - wish) + crowding(scene, fish, end, heading, option) * (meeting ? 0.15 : 1);
		if (cost >= lowest) continue;
		lowest = cost;
		turn = option;
	}
	// Each has its own pace, which slowly goes up and down. Turning takes longer.
	const drift = 0.5 + 0.5 * Math.sin(scene.firstStep * 0.35 + fish.id * 2.4);
	const pace = mix(stride.min, stride.max, drift) * (1 - 0.18 * Math.abs(turn / maxTurn)) * (meeting?.pace ?? 1);
	const direction = heading + turn;
	return { point: round({ x: end.x + Math.cos(direction) * pace, y: end.y + Math.sin(direction) * pace }), turn };
}

// Pairs up two fish that are already almost side by side, or on opposite sides of a circle, so they fall into it
// naturally. Until there is such a pair, everyone goes their own way.
function nextMeeting({ meeting, fish }: Koi): Meeting {
	if (meeting.steps > -meetingSteps.apart) return { ...meeting, steps: meeting.steps - 1 };
	const free = fish
		.filter(({ leaving }) => !leaving)
		.map(({ id, path }) => {
			const [before, end] = path.slice(-2);
			return { id, end, heading: angleBetween(before, end) };
		});
	let best = meeting;
	let lowest = 1.6; // anything worse isn't worth it
	for (const first of free) {
		for (const second of free) {
			if (first === second) continue;
			const gap = distance(first.end, second.end);
			const center = round({ x: (first.end.x + second.end.x) / 2, y: (first.end.y + second.end.y) / 2 });
			if (!isNearScreens(center, -90)) continue;
			for (const side of [-1, 1]) {
				const pair: [number, number] = [first.id, second.id];
				const consider = (kind: Meeting["kind"], cost: number) => {
					if (cost >= lowest) return;
					lowest = cost;
					best = { kind, fish: pair, steps: meetingSteps[kind], center, side };
				};
				const detour = [first, second].reduce((sum, { end, heading }) => {
					const along = angleBetween(center, end) + (side * Math.PI) / 2;
					return sum + Math.abs(wrap(heading - along));
				}, 0);
				consider("circle", detour + Math.abs(gap / 2 - circleRadius) / circleRadius);
				const isOnSide = Math.sin(angleBetween(first.end, second.end) - first.heading) * side > 0;
				const difference = Math.abs(wrap(first.heading - second.heading));
				if (isOnSide) consider("together", 0.4 + difference + Math.abs(gap - 150) / 150);
			}
		}
	}
	return best;
}

const padPlace = ({ x, y }: Point, { current, start }: Koi, now: number): Point => ({
	x: x + (current.x * (now - start)) / 1000,
	y: y + (current.y * (now - start)) / 1000,
});

// Replaces pads that drifted out of sight. New ones grow in open water, often next to another.
function nextPads(scene: Koi, now: number) {
	const pads = scene.pads.filter((pad) => isNearScreens(padPlace(pad, scene, now), pad.radius + 160));
	const isFirst = scene.pads.length === 0;
	let missing = wantedPads() - pads.filter((pad) => isNearScreens(padPlace(pad, scene, now), 0)).length;
	for (let attempt = 0; attempt < 30 && missing > 0 && pads.length < maxPads; attempt++) {
		const radius = Math.round(mix(padRadius.min, padRadius.max, Math.random() ** 1.4));
		const neighbour = Math.random() < 0.6 && pads.length ? pick(pads) : null;
		let place: Point;
		if (neighbour) {
			const angle = random(-Math.PI, Math.PI);
			const near = padPlace(neighbour, scene, now);
			const gap = neighbour.radius + radius + random(6, 22);
			place = { x: near.x + Math.cos(angle) * gap, y: near.y + Math.sin(angle) * gap };
		} else {
			// On the screen with the most room.
			const crowds = layout.screens.map((screen) => {
				const inside = pads.filter((pad) => isInside(padPlace(pad, scene, now), screen));
				return (inside.length + Math.random()) / (screen.width * screen.height);
			});
			const { x, y, width, height } = layout.screens[crowds.indexOf(Math.min(...crowds))];
			place = { x: random(x - 60, x + width + 60), y: random(y - 60, y + height + 60) };
		}
		const isFree = pads.every((pad) => distance(padPlace(pad, scene, now), place) > pad.radius + radius + 5);
		// Large open areas stay open, so the fish are easy to see.
		const near = pads.filter((pad) => distance(padPlace(pad, scene, now), place) < 260).length;
		if (!isFree || near > 3 || !isNearScreens(place, 110)) continue;
		const moved = padPlace({ x: 0, y: 0 }, scene, now);
		pads.push({
			...round({ x: place.x - moved.x, y: place.y - moved.y }),
			radius,
			angle: Math.round(random(0, 628)) / 100,
			spin: Math.round(random(-30, 30)) / 1000,
			flower: radius > 50 && Math.random() < 0.3,
			born: Math.round(now + (isFirst ? random(-500, 1500) : random(600, 2500))),
		});
		missing--;
		if (!isFirst) break; // one at a time
	}
	return pads;
}

function firstScene(now: number): Koi {
	const direction = random(-Math.PI, Math.PI);
	let scene: Koi = {
		pattern: "koi",
		start: Math.round(now) - history * step,
		firstStep: 0,
		fish: [],
		nextId: 0,
		meeting: { kind: "circle", fish: [-1, -1], steps: 0, center: { x: 0, y: 0 }, side: 1 },
		visited: {},
		current: { x: Math.cos(direction) * currentSpeed, y: Math.sin(direction) * currentSpeed },
		pads: [],
		ripples: [],
	};
	while (scene.fish.length < wantedFish())
		scene = { ...scene, fish: [...scene.fish, newFish(scene, history + 3)], nextId: scene.nextId + 1 };
	return { ...scene, pads: nextPads(scene, now) };
}

const isBusy = ({ meeting }: Koi, { id, leaving }: Fish) => leaving || (meeting.steps > 0 && meeting.fish.includes(id));

// Sends the nearest fish to every screen that has been empty for a while, if none is on its way yet.
function callFish(scene: Koi, fish: Fish[]) {
	for (const screen of layout.screens) {
		const isCalled = fish.some((one) => !isBusy(scene, one) && isInside(one.goal, screen));
		if (isCalled || scene.firstStep - scene.visited[screen.id] < patience) continue;
		const middle = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
		const away = fish.map((one) =>
			isBusy(scene, one) ? Infinity : distance(one.path[one.path.length - 1], middle),
		);
		const nearest = away.indexOf(Math.min(...away));
		if (away[nearest] < Infinity) fish[nearest].goal = { ...round(pointOn(screen)), steps: 16 };
	}
}

// Adds a point to every path, and drops the oldest.
function nextStep(current: Koi, now: number): Koi {
	const scene = { ...current, meeting: nextMeeting(current), visited: {} as Record<string, number> };
	const swimming = current.fish.filter((fish) => !fish.leaving || isNearScreens(fish.path[0], 420));
	const staying = swimming.filter((fish) => !fish.leaving).length;
	const ripples = current.ripples.filter((ripple) => now < ripple.start + rippleTime);
	for (const screen of layout.screens) {
		const isVisited = swimming.some((fish) => isInside(fish.path[history], screen, -40));
		scene.visited[screen.id] = isVisited ? current.firstStep : (current.visited[screen.id] ?? 0);
	}
	const fish = swimming.map((fish, index): Fish => {
		const { point, turn } = nextPoint(scene, fish);
		const passed = fish.path.length - 1; // the point where it turns, reached two steps later
		if (Math.abs(turn) > 0.4 && ripples.length < 10 && Math.random() < 0.5) {
			const start = current.start + (current.firstStep + passed + 0.3) * step;
			ripples.push({ ...fish.path[passed], start, size: Math.round(random(7, 13)) });
		}
		const leaving = fish.leaving || (staying > wantedFish() && index === 0);
		let goal = { ...fish.goal, steps: fish.goal.steps - 1 };
		if (leaving) goal = fish.leaving ? goal : { x: layout.bounds.x - 3000, y: point.y, steps: 1000 };
		else if (goal.steps <= 0 || distance(point, goal) < arrival) goal = nextGoal(scene, point, fish.id);
		return {
			...fish,
			path: [...fish.path.slice(1), point],
			travelled: Math.round((fish.travelled + curveLength(fish.path)) * 10) / 10,
			goal,
			leaving,
		};
	});
	callFish(scene, fish);
	const next = { ...scene, firstStep: current.firstStep + 1, fish, ripples };
	if (staying < wantedFish() && fish.length) {
		next.fish = [...fish, newFish(next, fish[0].path.length)];
		next.nextId++;
	}
	return { ...next, pads: nextPads(next, now) };
}

// ---- Drawing

// Where the curve is, some way (0 to 1) from the point at the index to the next. It's a uniform cubic B-spline, so
// direction and bend never jump from one part to the next.
function curveAt(path: Point[], index: number, along: number): Point {
	const rest = 1 - along;
	const weights = [
		(rest * rest * rest) / 6,
		(3 * along ** 3 - 6 * along ** 2 + 4) / 6,
		(-3 * along ** 3 + 3 * along ** 2 + 3 * along + 1) / 6,
		(along * along * along) / 6,
	];
	let x = 0;
	let y = 0;
	weights.forEach((weight, i) => {
		const point = path[clamp(index + i - 1, 0, path.length - 1)];
		x += point.x * weight;
		y += point.y * weight;
	});
	return { x, y };
}

const lengthSteps = 8;
// Of the part between the second and third point, which is the first part of the curve.
function curveLength(path: Point[], index = 1, until = 1) {
	let length = 0;
	let previous = curveAt(path, index, 0);
	for (let i = 1; i <= lengthSteps; i++) {
		const point = curveAt(path, index, (i / lengthSteps) * until);
		length += distance(previous, point);
		previous = point;
	}
	return length;
}

// The middle line of the body, from the nose to the tips of the tail, as points at equal distances.
const spineParts = 30;
const spineEnd = 1.36; // in body lengths, including the tail
type Spine = { points: Point[]; normals: Point[]; length: number; sway: number; phase: number };

function spineOf(fish: Fish, position: number, offset: Point): Spine {
	const { path, length } = fish;
	const index = Math.floor(position);
	let phase = fish.travelled;
	for (let i = 1; i < index; i++) phase += curveLength(path, i);
	const intoPart = curveLength(path, index, position - index);
	phase = ((phase + intoPart) / (length * 0.5)) * Math.PI * 2;

	const ahead = curveAt(path, index, clamp(position - index + 0.05));
	const behind = curveAt(path, index, clamp(position - index - 0.05));
	const speed = distance(ahead, behind) * 10; // per step
	const sway = clamp(speed / stride.max, 0.4, 1.3);

	// Walk back along the curve, dropping a point after every part of the body.
	const gap = (length * spineEnd) / spineParts;
	const points: Point[] = [curveAt(path, index, position - index)];
	let previous = points[0];
	let left = gap;
	for (let time = position - 0.1; points.length <= spineParts; time -= 0.1) {
		const part = Math.floor(time);
		// Before the start of the path, carry on straight.
		const straight = {
			x: previous.x + (path[0].x - path[1].x) * 0.1,
			y: previous.y + (path[0].y - path[1].y) * 0.1,
		};
		const point = part >= 1 ? curveAt(path, part, time - part) : straight;
		let size = distance(previous, point);
		while (size >= left && points.length <= spineParts) {
			const amount = left / size;
			previous = { x: mix(previous.x, point.x, amount), y: mix(previous.y, point.y, amount) };
			points.push(previous);
			size -= left;
			left = gap;
		}
		left -= size;
		previous = point;
	}
	// The wave runs from the head to the tail and gets wider on the way.
	const straightNormals = normalsOf(points);
	const waved = points.map((point, i) => {
		const u = (i / spineParts) * spineEnd;
		const size = length * 0.062 * sway * (0.12 + u * u) * Math.sin(phase - u * 4.6);
		return {
			x: point.x + straightNormals[i].x * size - offset.x,
			y: point.y + straightNormals[i].y * size - offset.y,
		};
	});
	return { points: waved, normals: normalsOf(waved), length, sway, phase };
}

// Pointing to the right hand side of the fish.
function normalsOf(points: Point[]) {
	return points.map((_, i) => {
		const front = points[Math.max(i - 1, 0)];
		const back = points[Math.min(i + 1, points.length - 1)];
		const size = distance(front, back) || 1;
		return { x: -(front.y - back.y) / size, y: (front.x - back.x) / size };
	});
}

// A place on the body: along it from the nose (0) to the end (1) and the tail beyond, and sideways. In body lengths.
function onBody({ points, normals, length }: Spine, along: number, across: number): Point {
	const place = clamp((along / spineEnd) * spineParts, 0, spineParts - 0.001);
	const i = Math.floor(place);
	const rest = place - i;
	return {
		x: mix(points[i].x, points[i + 1].x, rest) + mix(normals[i].x, normals[i + 1].x, rest) * across * length,
		y: mix(points[i].y, points[i + 1].y, rest) + mix(normals[i].y, normals[i + 1].y, rest) * across * length,
	};
}

// Half the width of the body along its length, in body lengths.
const widths = [
	[0, 0],
	[0.012, 0.026],
	[0.04, 0.046],
	[0.09, 0.064],
	[0.16, 0.082],
	[0.25, 0.098],
	[0.36, 0.104],
	[0.48, 0.098],
	[0.6, 0.081],
	[0.72, 0.058],
	[0.82, 0.038],
	[0.9, 0.027],
	[0.97, 0.024],
];

// A closed smooth shape that passes close to every point.
function smoothShape(context: CanvasRenderingContext2D, points: Point[]) {
	const last = points[points.length - 1];
	context.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
	points.forEach((point, i) => {
		const next = points[(i + 1) % points.length];
		context.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
	});
	context.closePath();
}

function traceBody(context: CanvasRenderingContext2D, spine: Spine) {
	const right = widths.map(([along, across]) => onBody(spine, along, across));
	const left = widths.slice(1).map(([along, across]) => onBody(spine, along, -across));
	smoothShape(context, [...right, ...left.reverse()]);
}

// Two long lobes with pointed tips, that open and close a little as the tail sways.
function traceTail(context: CanvasRenderingContext2D, spine: Spine) {
	const at = (along: number, across: number) => onBody(spine, along, across);
	const open = 1 + 0.14 * Math.sin(spine.phase * 0.5);
	for (const side of [-1, 1]) {
		const wide = side * open;
		const [root, a, b, tip, c, d, notch] = [
			at(0.86, side * 0.022),
			at(0.98, wide * 0.05),
			at(1.1, wide * 0.155),
			at(1.33, wide * 0.15),
			at(1.22, wide * 0.105),
			at(1.12, wide * 0.05),
			at(1.09, 0),
		];
		const base = at(0.86, 0);
		context.moveTo(base.x, base.y);
		context.lineTo(root.x, root.y);
		context.bezierCurveTo(a.x, a.y, b.x, b.y, tip.x, tip.y);
		context.bezierCurveTo(c.x, c.y, d.x, d.y, notch.x, notch.y);
		context.closePath();
	}
}

// A fan at the side of the body: where it starts, how long it is and how far it points out (radians from backwards).
type Fin = { along: number; across: number; size: number; angle: number; side: number };

const finsOf = ({ phase }: Spine): Fin[] =>
	[-1, 1].flatMap((side) => [
		{ along: 0.23, across: 0.08, size: 0.25, angle: 0.92 + 0.2 * Math.sin(phase * 0.5 + side * 0.5), side },
		{ along: 0.57, across: 0.07, size: 0.13, angle: 0.62 + 0.14 * Math.sin(phase * 0.5 + 2 + side * 0.5), side },
	]);

// Turns a place on the fin, along and across it, into a place in the pond.
function finPlace(spine: Spine, { along, across, size, angle, side }: Fin) {
	const root = onBody(spine, along, across * side);
	const back = onBody(spine, along + 0.05, across * side);
	const direction = angleBetween(root, back) - angle * side;
	const length = size * spine.length;
	const [cos, sin] = [Math.cos(direction) * length, Math.sin(direction) * length];
	return (x: number, y: number): Point => ({
		x: root.x + cos * x - sin * y * side,
		y: root.y + sin * x + cos * y * side,
	});
}

function traceFin(context: CanvasRenderingContext2D, spine: Spine, fin: Fin) {
	const at = finPlace(spine, fin);
	const curve = (a: Point, b: Point, c: Point) => context.bezierCurveTo(a.x, a.y, b.x, b.y, c.x, c.y);
	const start = at(-0.12, -0.12);
	context.moveTo(start.x, start.y);
	curve(at(0.3, -0.24), at(0.75, -0.26), at(1, -0.06));
	curve(at(1.06, 0.12), at(0.9, 0.4), at(0.66, 0.46));
	curve(at(0.42, 0.5), at(0.2, 0.3), at(-0.12, 0.3));
	context.closePath();
}

function traceRays(context: CanvasRenderingContext2D, spine: Spine, fins: Fin[]) {
	const line = (from: Point, control: Point, to: Point) => {
		context.moveTo(from.x, from.y);
		context.quadraticCurveTo(control.x, control.y, to.x, to.y);
	};
	for (const fin of fins) {
		const at = finPlace(spine, fin);
		for (let i = 0; i < 4; i++) {
			const angle = mix(-0.06, 0.52, i / 3);
			const reach = mix(0.86, 0.68, i / 3);
			line(
				at(0.24, angle * 0.24),
				at(reach * 0.6, angle * 0.5),
				at(reach * Math.cos(angle), reach * Math.sin(angle)),
			);
		}
	}
	for (const side of [-1, 1]) {
		for (let i = 0; i < 3; i++) {
			const across = side * mix(0.03, 0.115, i / 2);
			line(
				onBody(spine, 0.93, side * mix(0.004, 0.016, i / 2)),
				onBody(spine, 1.05, across * 0.55),
				onBody(spine, mix(1.11, 1.24, i / 2), across),
			);
		}
	}
}

// How a fish is marked. Always the same for the same look, so it's only worked out once.
type Patch = { points: [number, number][]; dark: boolean };
type Variety = "white" | "threeColours" | "crown" | "gold" | "dark";
type Markings = { variety: Variety; patches: Patch[] };
const varieties: Variety[] = ["white", "threeColours", "gold", "white", "dark", "crown"];
const markingsCache = new Map<number, Markings>();

function markingsOf({ look, id }: Fish): Markings {
	const known = markingsCache.get(look);
	if (known) return known;
	// Numbers that look random, but are the same on every screen.
	let seed = look * 1000;
	const next = (min: number, max: number) => {
		seed = (seed * 9301 + 49.297) % 233.28;
		return mix(min, max, seed / 233.28);
	};
	const variety = varieties[id % varieties.length];
	// An uneven round shape.
	const blob = (along: number, across: number, long: number, wide: number, dark = false): Patch => ({
		points: Array.from({ length: 9 }, (_, i) => {
			const angle = (i / 9) * Math.PI * 2;
			const size = next(0.72, 1.25);
			return [along + Math.cos(angle) * long * size, across + Math.sin(angle) * wide * size];
		}),
		dark,
	});
	const patches: Patch[] = [];
	if (variety === "crown") patches.push(blob(0.14, 0, 0.075, 0.062));
	else if (variety !== "gold") {
		// From head to tail, each leaning to one side.
		let side = next(0, 1) < 0.5 ? -1 : 1;
		for (let along = next(0.1, 0.16); along < 0.86; along += next(0.21, 0.29)) {
			patches.push(blob(along, side * next(0.015, 0.05), next(0.07, 0.115), next(0.055, 0.09)));
			side = -side;
		}
		if (variety === "threeColours")
			for (let i = 0; i < 5; i++)
				patches.push(blob(0.26 + i * 0.13, next(-0.07, 0.07), next(0.02, 0.036), next(0.014, 0.026), true));
	}
	if (markingsCache.size > 50) markingsCache.clear();
	const markings = { variety, patches };
	markingsCache.set(look, markings);
	return markings;
}

type Colors = ReturnType<typeof palette>;

const isVisible = (points: Point[], view: Box, margin: number) => points.some((point) => isInside(point, view, margin));

function drawFish(context: CanvasRenderingContext2D, fish: Fish, spine: Spine, colors: Colors) {
	const { variety, patches } = markingsOf(fish);
	const body = { gold: colors.accent, dark: colors.darkest }[variety as string] ?? colors.lightest;
	const mark = variety === "dark" ? colors.lightest : colors.accent;
	const fin = variety === "gold" ? colors.accent : colors.lighter;
	const fins = finsOf(spine);
	const { length } = spine;

	context.fillStyle = fin;
	context.beginPath();
	traceTail(context, spine);
	for (const item of fins) traceFin(context, spine, item);
	context.fill();
	context.strokeStyle = variety === "gold" ? colors.lightest : colors.base;
	context.lineWidth = length * 0.006;
	context.lineCap = "round";
	context.beginPath();
	traceRays(context, spine, fins);
	context.stroke();

	context.save();
	context.fillStyle = body;
	context.beginPath();
	traceBody(context, spine);
	context.fill();
	context.clip();
	for (const dark of [false, true]) {
		context.fillStyle = dark ? colors.darkest : mark;
		context.beginPath();
		for (const patch of patches)
			if (patch.dark === dark)
				smoothShape(
					context,
					patch.points.map(([along, across]) => onBody(spine, along, across)),
				);
		context.fill();
	}
	context.restore();

	// The back fin, seen from above as a thin blade, and the eyes.
	context.fillStyle = variety === "dark" ? colors.lighter : colors.lightest;
	const blade = [0.36, 0.44, 0.54, 0.64, 0.72];
	const thickness = [0, 0.011, 0.015, 0.011, 0];
	context.beginPath();
	smoothShape(context, [
		...blade.map((along, i) => onBody(spine, along, thickness[i])),
		...blade.map((along, i) => onBody(spine, along, -thickness[i])).reverse(),
	]);
	context.fill();
	context.fillStyle = variety === "dark" ? colors.lightest : colors.darkest;
	context.beginPath();
	for (const side of [-1, 1]) {
		const eye = onBody(spine, 0.075, side * 0.047);
		context.moveTo(eye.x + length * 0.0105, eye.y);
		context.arc(eye.x, eye.y, length * 0.0105, 0, Math.PI * 2);
	}
	context.fill();
}

// The fish swim just above the bottom, so their shadow is close.
function drawShadow(context: CanvasRenderingContext2D, spine: Spine) {
	context.beginPath();
	traceBody(context, spine);
	context.fill();
	context.beginPath();
	traceTail(context, spine);
	for (const fin of finsOf(spine)) traceFin(context, spine, fin);
	context.fill();
}

function drawPad(
	context: CanvasRenderingContext2D,
	pad: Pad,
	place: Point,
	now: number,
	start: number,
	colors: Colors,
) {
	const radius = pad.radius * ease((now - pad.born) / padGrowth);
	const angle = pad.angle + (pad.spin * (now - start)) / 1000;
	const notch = 0.3;
	context.fillStyle = colors.darker;
	context.beginPath();
	context.moveTo(place.x, place.y);
	context.arc(place.x, place.y, radius, angle + notch, angle + Math.PI * 2 - notch);
	context.closePath();
	context.fill();
	context.strokeStyle = colors.base;
	context.lineWidth = radius * 0.035;
	context.beginPath();
	for (let i = 1; i < 9; i++) {
		const vein = angle + notch + (i / 9) * (Math.PI * 2 - 2 * notch);
		context.moveTo(place.x + Math.cos(vein) * radius * 0.16, place.y + Math.sin(vein) * radius * 0.16);
		context.lineTo(place.x + Math.cos(vein) * radius * 0.8, place.y + Math.sin(vein) * radius * 0.8);
	}
	context.stroke();
	if (pad.flower) drawFlower(context, place, radius * 0.62, angle, colors);
}

function drawFlower(context: CanvasRenderingContext2D, place: Point, radius: number, angle: number, colors: Colors) {
	const petals = (count: number, size: number, turn: number, color: string) => {
		context.fillStyle = color;
		context.beginPath();
		for (let i = 0; i < count; i++) {
			const direction = angle + turn + (i / count) * Math.PI * 2;
			const at = (along: number, sideways: number) => [
				place.x + Math.cos(direction + sideways) * size * along,
				place.y + Math.sin(direction + sideways) * size * along,
			];
			const [ax, ay] = at(0.7, 0.5);
			const [tx, ty] = at(1, 0);
			const [bx, by] = at(0.7, -0.5);
			context.moveTo(place.x, place.y);
			context.quadraticCurveTo(ax, ay, tx, ty);
			context.quadraticCurveTo(bx, by, place.x, place.y);
		}
		context.fill();
	};
	petals(8, radius, 0, colors.lighter);
	petals(8, radius * 0.74, Math.PI / 8, colors.lightest);
	context.fillStyle = colors.accent;
	context.beginPath();
	context.arc(place.x, place.y, radius * 0.2, 0, Math.PI * 2);
	context.fill();
}

function drawRipple(context: CanvasRenderingContext2D, { start, size }: Ripple, place: Point, now: number) {
	const age = now - start;
	if (age <= 0 || age >= rippleTime) return;
	for (let ring = 0; ring < 2; ring++) {
		const radius = (age / 1000) * rippleSpeed - ring * 34;
		if (radius <= 0) continue;
		// Thins out until it's gone, instead of fading.
		context.lineWidth = size * Math.sin(Math.PI * Math.sqrt(age / rippleTime)) * (1 - ring * 0.4);
		context.beginPath();
		context.arc(place.x, place.y, radius, 0, Math.PI * 2);
		context.stroke();
	}
}

export const koi: Pattern<Koi> = {
	name: "koi",
	items: surface.items,

	next(current, now) {
		if (!current) return firstScene(now);
		// The curve ends two points before the end of the path.
		const end = current.start + (current.firstStep + current.fish[0].path.length - 2) * step;
		return now > end - lead ? nextStep(current, now) : null;
	},

	draw(scene, now, view) {
		const { bounds } = layout;
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const position = (now - scene.start) / step - scene.firstStep;

		context.strokeStyle = colors.lighter;
		for (const ripple of scene.ripples)
			drawRipple(context, ripple, { x: ripple.x - bounds.x, y: ripple.y - bounds.y }, now);

		// Working out a body takes a while, so first skip fish that are nowhere near.
		const isNear = ({ path, length }: Fish) => {
			const { x, y } = path[clamp(Math.floor(position), 0, path.length - 1)];
			return isInside({ x: x - bounds.x, y: y - bounds.y }, view, length * 2);
		};
		const swimming = scene.fish
			.filter(isNear)
			.map((fish) => ({ fish, spine: spineOf(fish, position, bounds) }))
			.filter(({ spine }) => isVisible(spine.points, view, spine.length * 0.35));
		context.fillStyle = colors.darker;
		context.globalAlpha = 0.55;
		context.save();
		context.translate(12, 20);
		for (const { spine } of swimming) drawShadow(context, spine);
		context.restore();
		context.globalAlpha = 1;
		for (const { fish, spine } of swimming) drawFish(context, fish, spine, colors);

		for (const pad of scene.pads) {
			const place = padPlace(pad, scene, now);
			const local = { x: place.x - bounds.x, y: place.y - bounds.y };
			if (now > pad.born && isInside(local, view, pad.radius))
				drawPad(context, pad, local, now, scene.start, colors);
		}
	},
};
