// A transit map that keeps drawing itself, spanning all screens. Lines grow from screen to screen, only ever in
// eight directions and with round bends. They cross each other cleanly or run side by side for a while. Stations pop
// up behind the growing end, and trains follow. After a while a line rolls itself up from its start, which makes room for a
// new one, so the map never stops changing but never starts over.
// Lines follow an invisible grid: every line goes from one grid point to one of the eight around it. The master
// plans the whole route of a line before it starts, around the lines that are already there.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
type Line = {
	id: number;
	from: Point; // on the grid, so in columns and rows
	route: number[]; // the direction of every step (0 to 7, clockwise from the right)
	lane: number; // -1, 0 or 1: how far to the right of the grid it runs, so lines can share a stretch
	color: LineColor;
	stops: number[]; // which grid points along the route have a station. The first and last always do
	start: number; // in server time (ms)
	leave: number | null; // when it starts to roll up, once that's known
	speed: number; // of its trains, in pixels per second
	gap: number; // between its trains, in pixels
};
type Metro = {
	pattern: "metro";
	lines: Line[]; // from bottom to top
	nextId: number;
	next: number; // earliest time for another line, in server time (ms)
};

const cell = 130; // between grid points, in CSS pixels
const lineWidth = 22;
const laneWidth = 31; // from the middle of a line to the middle of the one next to it
const outline = 4.5; // of the background colour around each line, which keeps crossings clear
const bendRadius = 92; // of a line in the middle lane
const stationSize = 15; // radius
const lineSpeed = 82; // of both ends, in pixels per second
const trainSpeed = { min: 92, max: 110 }; // always faster than the line, so its end never catches up
const trainGap = { min: 420, max: 800 };
const cars = { count: 3, length: 28, gap: 5, width: 11 };

const lead = 700; // how long before it shows everything is chosen (ms)
const interval = { min: 5000, max: 8000 }; // between new lines (ms)
const fillInterval = 600; // the same, until there are enough
const fullness = 1; // how many grid points have a line, on average, when it's full
const shortestStay = 20_000; // of a line, before it rolls up (ms)
const steps = { min: 5, max: 26 }; // of a route
const attempts = 12; // starting points to choose from for every new line
const firstLines = 6;
const firstAttempts = 3; // the same for the first ones, so the map fills up quickly

const lineColors = ["lightest", "darker", "lighter", "darkest", "accent"] as const;
type LineColor = (typeof lineColors)[number];
// How often each is used, compared to the others.
const colorWeights: Record<LineColor, number> = { lightest: 1.1, darker: 1.3, lighter: 1.2, darkest: 0.6, accent: 0.7 };

const surface = createSurface();

const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

const columns = [1, 1, 0, -1, -1, -1, 0, 1];
const rows = [0, 1, 1, 1, 0, -1, -1, -1];
const stepLength = (direction: number) => (direction % 2 ? Math.SQRT2 : 1) * cell;
// How far to turn from one direction to another, in eighths. From -3 to 4, positive is clockwise.
const turnBetween = (from: number, to: number) => ((to - from + 11) % 8) - 3;
// A number for every grid point, as that's faster to look up than text. Repeats after 1024 columns or rows.
const keyOf = ({ x, y }: Point) => ((y & 1023) << 10) | (x & 1023);

function gridPointsOf({ from, route }: Pick<Line, "from" | "route">) {
	const points = [from];
	for (const direction of route) {
		const { x, y } = points[points.length - 1];
		points.push({ x: x + columns[direction], y: y + rows[direction] });
	}
	return points;
}

// ---- Shape of a line, shared by the master and the drawing

// Straight parts and bends in between, with where they start along the line.
type Part = { at: number; length: number; from: Point; to: Point; bend?: Bend };
type Bend = { center: Point; radius: number; start: number; end: number }; // angles in radians
// The same for every screen, and in absolute pixels.
type Shape = { parts: Part[]; length: number; stations: Station[] };
type Station = { key: number; at: number; place: Point; direction: number; isEnd: boolean };

const shapes = new Map<string, Shape>(); // worked out once for every line

function shapeOf(line: Line): Shape {
	const { from, route, lane, id, start } = line;
	const cacheKey = `${id} ${start}`;
	const known = shapes.get(cacheKey);
	if (known) return known;

	const grid = gridPointsOf(line);
	const unit = route.map((direction) => {
		const size = Math.hypot(columns[direction], rows[direction]);
		return { x: columns[direction] / size, y: rows[direction] / size };
	});
	const side = lane * laneWidth;
	// The corners of the line. In a bend, both directions have to stay in their lane.
	const corners = grid.map((point, i) => {
		const before = unit[Math.max(i - 1, 0)];
		const after = unit[Math.min(i, route.length - 1)];
		const scale = side / (1 + before.x * after.x + before.y * after.y);
		return {
			x: point.x * cell - (before.y + after.y) * scale,
			y: point.y * cell + (before.x + after.x) * scale,
		};
	});

	const parts: Part[] = [];
	let at = 0;
	const add = (part: Omit<Part, "at">) => {
		parts.push({ ...part, at });
		at += part.length;
	};
	let current = corners[0];
	const places = [0]; // of every grid point along the line
	for (let i = 1; i < corners.length; i++) {
		const turn = i < route.length ? turnBetween(route[i - 1], route[i]) : 0;
		const corner = corners[i];
		// Lanes on the inside of a bend turn more sharply, so they stay parallel.
		const radius = bendRadius - Math.sign(turn) * side;
		const cut = radius * Math.tan((Math.abs(turn) * Math.PI) / 8);
		const end = { x: corner.x - unit[i - 1].x * cut, y: corner.y - unit[i - 1].y * cut };
		const isStraightOn = turn === 0 && i < corners.length - 1;
		const length = Math.hypot(end.x - current.x, end.y - current.y);
		if (isStraightOn) {
			places.push(at + length);
			continue;
		}
		add({ from: current, to: end, length });
		if (!turn) {
			places.push(at);
			break;
		}
		const sign = Math.sign(turn);
		const center = { x: end.x - unit[i - 1].y * radius * sign, y: end.y + unit[i - 1].x * radius * sign };
		const startAngle = Math.atan2(end.y - center.y, end.x - center.x);
		const endAngle = startAngle + (turn * Math.PI) / 4;
		const next = { x: center.x + Math.cos(endAngle) * radius, y: center.y + Math.sin(endAngle) * radius };
		const bendLength = (radius * Math.abs(turn) * Math.PI) / 4;
		places.push(at + bendLength / 2);
		add({
			from: end,
			to: next,
			length: bendLength,
			bend: { center, radius, start: startAngle, end: endAngle },
		});
		current = next;
	}

	const last = grid.length - 1;
	const stations = [0, ...line.stops, last].map((i) => ({
		key: keyOf(grid[i]),
		at: places[i],
		place: corners[i],
		direction: route[Math.min(i, last - 1)],
		isEnd: i === 0 || i === last,
	}));
	if (shapes.size > 100) shapes.clear();
	const shape = { parts, length: at, stations };
	shapes.set(cacheKey, shape);
	return shape;
}

// How far both ends have come, in pixels along the line. They set off gently.
function endsOf({ start, leave }: Line, now: number) {
	const travel = (since: number) => {
		const seconds = Math.max(now - since, 0) / 1000;
		const warmUp = 1.5;
		return lineSpeed * (seconds < warmUp ? seconds ** 2 / (2 * warmUp) : seconds - warmUp / 2);
	};
	return { head: travel(start), tail: leave === null ? 0 : travel(leave) };
}

// ---- Planning, on the master

// How a line passes a grid point. The first has no way in, and the last no way out.
type Pass = { line: number; lane: number; in?: number; out?: number; stop: boolean };
type Passes = Map<number, Pass[]>;

function mapOf(lines: Line[]): Passes {
	const map: Passes = new Map();
	for (const line of lines) {
		gridPointsOf(line).forEach((point, i) => {
			const key = keyOf(point);
			const passes = map.get(key) ?? [];
			const stop = i === 0 || i === line.route.length || line.stops.includes(i);
			passes.push({ line: line.id, lane: line.lane, in: line.route[i - 1], out: line.route[i], stop });
			map.set(key, passes);
		});
	}
	return map;
}

// Whether two lines can share a grid point and still look tidy.
function fits(a: Pass, b: Pass) {
	if (a.in === undefined || a.out === undefined || b.in === undefined || b.out === undefined) return false;
	const isStraight = (pass: Pass) => pass.in === pass.out;
	if (a.in === b.in && a.out === b.out) return a.lane !== b.lane; // side by side
	// A crossing. If there's a station, both have to go through its middle.
	if (isStraight(a) && isStraight(b))
		return a.in % 4 !== b.in % 4 && ((!a.stop && !b.stop) || (a.lane === 0 && b.lane === 0));
	// One joins or leaves the other. It has to be on the outside, or it would cut across.
	if (a.in !== b.in && a.out !== b.out) return false;
	if (a.stop || b.stop || a.lane === b.lane) return false;
	const [bending, other] = isStraight(b) ? [a, b] : [b, a];
	if (!isStraight(other)) return false;
	const turn = turnBetween(bending.in!, bending.out!);
	return (bending.lane - other.lane) * turn > 0;
}

const placeOf = ({ x, y }: Point) => ({ x: x * cell, y: y * cell });

const isInside = ({ x, y }: Point, box: Box, margin = 0) =>
	x > box.x - margin && x < box.x + box.width + margin && y > box.y - margin && y < box.y + box.height + margin;

// One grid point on the way of a possible route.
type Stop = {
	point: Point;
	direction: number; // of the step towards it
	length: number; // steps so far
	cost: number;
	gain: number; // how much the route shows where there was little to see
	previous: Stop | null;
};

// Every place that a line could go from here, while fitting in with all other lines. The way there isn't the shortest,
// because every stretch gets a random cost, which also makes each one different.
function findRoutes(map: Passes, from: Point, lane: number, coverage: number[]) {
	const { bounds, screens } = layout;
	const margin = cell * 1.5;
	const area = {
		x: bounds.x - margin,
		y: bounds.y - margin,
		width: bounds.width + margin * 2,
		height: bounds.height + margin * 2,
	};
	const gainAt = (point: Point) => {
		const index = screens.findIndex((screen) => isInside(placeOf(point), screen, -10));
		return index === -1 ? 0 : 1 / (0.2 + coverage[index]);
	};
	const found: Stop[] = [];
	const sway = new Map<number, number>();
	const done = new Set<number>();
	const queue: Stop[] = [{ point: from, direction: -1, length: 0, cost: 0, gain: gainAt(from), previous: null }];
	while (queue.length) {
		const current = queue.pop()!; // the lowest cost is last
		const { point, direction } = current;
		const key = keyOf(point);
		const state = key * 9 + direction + 1;
		if (done.has(state)) continue;
		done.add(state);
		if (current.length >= steps.min && !map.has(key)) found.push(current);
		if (current.length >= steps.max) continue;
		const others = map.get(key) ?? [];
		for (let next = 0; next < 8; next++) {
			const turn = direction === -1 ? 0 : turnBetween(direction, next);
			if (Math.abs(turn) > 1) continue; // only gentle bends
			const target = { x: point.x + columns[next], y: point.y + rows[next] };
			if (!isInside(placeOf(target), area)) continue;
			const pass: Pass = { line: -1, lane, in: direction === -1 ? undefined : direction, out: next, stop: false };
			if (others.some((other) => !fits(pass, { ...other, stop: other.stop && !isAlong(pass, other) }))) continue;
			// Three lines through one point would look like a knot.
			const ways = new Set(others.map((other) => other.in! % 4));
			if (ways.size > 1 && !ways.has(next % 4)) continue;
			// Lines that share the way lie right next to each other, without a gap for a third one.
			const beside = others.filter((other) => other.in === pass.in || other.out === pass.out);
			if (beside.length && !beside.some((other) => Math.abs(other.lane - lane) === 1)) continue;
			// Diagonals can cross halfway, which is fine. Running next to another line isn't as nice as sharing the way.
			const isShared = others.some((other) => other.out === next);
			const edge = key * 8 + next;
			let random = sway.get(edge);
			if (random === undefined) sway.set(edge, (random = 0.6 + Math.random() * 1.1));
			const isNextToOther = [2, 6].some((side) => {
				const beside = { x: point.x + columns[(next + side) % 8], y: point.y + rows[(next + side) % 8] };
				return (map.get(keyOf(beside)) ?? []).some(({ out }) => out !== undefined && out % 4 === next % 4);
			});
			const size =
				(stepLength(next) / cell) *
				random *
				(isShared ? 0.45 : 1) *
				(isNextToOther ? 1.5 : 1) *
				(isVisible(target) ? 1 : 1.8);
			const cost = current.cost + size + Math.abs(turn) * 0.9;
			const item: Stop = {
				point: target,
				direction: next,
				length: current.length + 1,
				cost,
				gain: current.gain + gainAt(target),
				previous: current,
			};
			// Keep the queue sorted.
			let low = 0;
			let high = queue.length;
			while (low < high) {
				const middle = (low + high) >> 1;
				if (queue[middle].cost > cost) low = middle + 1;
				else high = middle;
			}
			queue.splice(low, 0, item);
		}
	}
	return found;
}

const isVisible = (point: Point) => layout.screens.some((screen) => isInside(placeOf(point), screen, 40));

// Straight on in the same direction, so a station of one can stretch to the other.
const isAlong = (a: Pass, b: Pass) => a.in === a.out && b.in === b.out && a.in === b.in;

// How much of each screen's own area is covered by lines, in grid steps.
const coverageOf = (lines: Line[]) =>
	layout.screens.map((screen) => {
		const points = lines.filter(({ leave }) => leave === null).flatMap(gridPointsOf);
		const inside = points.filter((point) => isInside(placeOf(point), screen)).length;
		return inside / ((screen.width * screen.height) / cell ** 2);
	});

const gridPointIn = ({ x, y, width, height }: Box, margin = 0): Point => ({
	x: Math.round(random(x - margin, x + width + margin) / cell),
	y: Math.round(random(y - margin, y + height + margin) / cell),
});

// Planning takes a while, so the master tries one starting point in every frame. This keeps the best one so far.
type Plan = Pick<Line, "from" | "route" | "lane">;
let draft: { lines: Line[]; map: Passes; coverage: number[]; tries: number; best: Plan | null; score: number } | null =
	null;

function improveDraft(lines: Line[], id: number) {
	if (draft?.lines !== lines) {
		draft = { lines, map: mapOf(lines), coverage: coverageOf(lines), tries: 0, best: null, score: 0 };
	}
	if (draft.tries++ >= attempts) return draft;
	const { map, coverage } = draft;
	const { screens } = layout;
	const lane = pick([-1, 0, 0, 1]);
	// The first ones start in sight, on every screen in turn. Others can also start just out of sight.
	const from =
		id < firstLines ? freePoint(map, screens[id % screens.length], -40) : freePoint(map, pick(screens), cell);
	if (map.has(keyOf(from))) return draft;
	const scored = findRoutes(map, from, lane, coverage)
		.map((stop) => ({ stop, score: stop.gain / Math.sqrt(stop.length + 4) }))
		.sort((a, b) => b.score - a.score);
	for (const { stop, score } of scored.slice(0, 20)) {
		if (score <= draft.score) break;
		const route: number[] = [];
		for (let step: Stop | null = stop; step?.previous; step = step.previous) route.unshift(step.direction);
		const points = gridPointsOf({ from, route });
		if (new Set(points.map(keyOf)).size < points.length || crossesItself(points, route)) continue;
		draft = { ...draft, best: { from, route, lane }, score };
		break;
	}
	return draft;
}

// One without lines, if there is any.
function freePoint(map: Passes, screen: Box, margin: number) {
	let point = gridPointIn(screen, margin);
	for (let i = 0; i < 20 && map.has(keyOf(point)); i++) point = gridPointIn(screen, margin);
	return point;
}

// Everything else about a line, once its route is known.
function lineOf(plan: Plan, lines: Line[], id: number, start: number): Line {
	const map = mapOf(lines);
	return {
		...plan,
		id,
		color: chooseColor(plan, lines, map),
		stops: chooseStops(plan, map),
		start: Math.round(start),
		leave: null,
		speed: Math.round(random(trainSpeed.min, trainSpeed.max)),
		gap: Math.round(random(trainGap.min, trainGap.max)),
	};
}

// Diagonal steps can also cross halfway between grid points.
function crossesItself(points: Point[], route: number[]) {
	const middles = route.map((direction, i) =>
		direction % 2 ? `${points[i].x + points[i + 1].x},${points[i].y + points[i + 1].y}` : `${i} straight`,
	);
	return new Set(middles).size < middles.length;
}

function chooseStops({ from, route, lane }: Plan, map: Passes) {
	const stops: number[] = [];
	let last = 0;
	gridPointsOf({ from, route }).forEach((point, i) => {
		if (i === 0 || i === route.length || route[i - 1] !== route[i]) return;
		const others = map.get(keyOf(point)) ?? [];
		const pass: Pass = { line: -1, lane, in: route[i - 1], out: route[i], stop: true };
		const isShared = others.every((other) => isAlong(pass, other));
		const isCrossing = others.length === 1 && lane === 0 && fits(pass, others[0]);
		const isPossible = isShared || isCrossing;
		// Lines that run together share all their stations.
		const isGiven = others.some((other) => other.stop);
		if (!isPossible || (!isGiven && (i - last < 2 || Math.random() < 0.4))) return;
		stops.push(i);
		last = i;
	});
	return stops;
}

// A different one than the lines it touches, and one that isn't used much.
function chooseColor(line: Pick<Line, "from" | "route">, lines: Line[], map: Passes): LineColor {
	const touching = new Set(
		gridPointsOf(line).flatMap((point) => (map.get(keyOf(point)) ?? []).map((pass) => pass.line)),
	);
	const scores = lineColors.map((color) => {
		const same = lines.filter((other) => other.color === color);
		const touches = same.filter(({ id }) => touching.has(id)).length;
		return (same.length + random(0.5, 1)) / colorWeights[color] + touches * 20;
	});
	return lineColors[scores.indexOf(Math.min(...scores))];
}

const isGone = (line: Line, now: number) => line.leave !== null && endsOf(line, now).tail > shapeOf(line).length + 100;

function averageCoverage(lines: Line[]) {
	const coverage = coverageOf(lines);
	return coverage.reduce((sum, value) => sum + value, 0) / coverage.length;
}

// ---- Drawing

type Colors = ReturnType<typeof palette>;

// Part of a line, from one place along it to another.
function trace(context: CanvasRenderingContext2D, { parts, length }: Shape, from: number, to: number) {
	const start = Math.max(from, 0);
	const end = Math.min(to, length);
	if (end <= start) return;
	let isFirst = true;
	for (const part of parts) {
		if (part.at + part.length <= start) continue;
		if (part.at >= end) break;
		const a = clamp((start - part.at) / part.length);
		const b = clamp((end - part.at) / part.length);
		if (part.bend) {
			const { center, radius, start, end } = part.bend;
			const first = mix(start, end, a);
			if (isFirst) context.moveTo(center.x + Math.cos(first) * radius, center.y + Math.sin(first) * radius);
			context.arc(center.x, center.y, radius, first, mix(start, end, b), end < start);
		} else {
			const { from, to } = part;
			if (isFirst) context.moveTo(mix(from.x, to.x, a), mix(from.y, to.y, a));
			context.lineTo(mix(from.x, to.x, b), mix(from.y, to.y, b));
		}
		isFirst = false;
	}
}

// Trains run from the start of the line to its end, one after another. They come out from under the first station and
// disappear under the last. The first arrives just after the line is finished.
function traceTrains(context: CanvasRenderingContext2D, line: Line, shape: Shape, now: number) {
	const { start, leave, speed, gap } = line;
	const finished = start + (shape.length / lineSpeed) * 1000 + 1500;
	const first = Math.max(finished - (shape.length / speed) * 1000, start + 1500);
	const trainLength = cars.count * (cars.length + cars.gap);
	const every = (gap / speed) * 1000;
	const travelled = (now - first) * (speed / 1000);
	for (let i = Math.max(Math.floor((travelled - shape.length - trainLength) / gap), 0); i * gap < travelled; i++) {
		if (leave !== null && first + i * every > leave - lead) break;
		const front = travelled - i * gap;
		for (let car = 0; car < cars.count; car++) {
			const carFront = front - car * (cars.length + cars.gap);
			trace(context, shape, carFront - cars.length + cars.width, carFront); // without its round ends
		}
	}
}

// Stations grow once the line has passed, and shrink before it rolls up. Where lines run side by side, one station
// stretches across all of them.
type Dot = { a: Point; b: Point; size: number };

function dotsOf(lines: Line[], now: number): Dot[] {
	const groups = new Map<number, { station: Station; shown: number }[]>();
	for (const line of lines) {
		const { head, tail } = endsOf(line, now);
		for (const station of shapeOf(line).stations) {
			// The first pops up as the line sets off, and the last goes with the end of the line.
			const isStart = station.at === 0;
			const grown = isStart ? (now - line.start + 500) / 700 : (head - station.at) / 60;
			const shrunk = isStart
				? line.leave === null
					? 0
					: (now - line.leave + 600) / 700
				: (tail - station.at + 70) / 60;
			const shown = ease(grown) * (1 - ease(shrunk));
			if (shown <= 0) continue;
			const group = groups.get(station.key) ?? [];
			group.push({ station, shown });
			groups.set(station.key, group);
		}
	}
	return [...groups.values()].map((group) => {
		// Lines that come or go pull the station towards them, or let go of it, gradually.
		const total = group.reduce((sum, { shown }) => sum + shown, 0);
		const middle = group.reduce(
			(sum, { station: { place }, shown }) => ({
				x: sum.x + (place.x * shown) / total,
				y: sum.y + (place.y * shown) / total,
			}),
			{ x: 0, y: 0 },
		);
		const angle = (group[0].station.direction * Math.PI) / 4 + Math.PI / 2;
		const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
		const sides = group.map(
			({ station: { place }, shown }) => ((place.x - middle.x) * cos + (place.y - middle.y) * sin) * shown,
		);
		// Larger where lines cross.
		const crossing = Math.max(
			...group.map(({ station, shown }) =>
				station.direction === group[0].station.direction ? 0 : shown * group[0].shown,
			),
		);
		const [low, high] = [Math.min(...sides), Math.max(...sides)];
		return {
			a: { x: middle.x + cos * low, y: middle.y + sin * low },
			b: { x: middle.x + cos * high, y: middle.y + sin * high },
			size: Math.max(...group.map(({ shown }) => shown)) * (1 + crossing * 0.35),
		};
	});
}

function drawDots(context: CanvasRenderingContext2D, dots: Dot[], colors: Colors) {
	context.lineCap = "round";
	for (const [color, width] of [
		[colors.darkest, stationSize * 2],
		[colors.lightest, stationSize * 2 - 11],
	] as const) {
		context.strokeStyle = color;
		for (const { a, b, size } of dots) {
			context.lineWidth = width * size;
			context.beginPath();
			context.moveTo(a.x, a.y);
			context.lineTo(b.x + 0.01, b.y); // a line without length isn't drawn everywhere
			context.stroke();
		}
	}
}

export const metro: Pattern<Metro> = {
	name: "metro",
	items: surface.items,

	next(current, now) {
		if (!current) return { pattern: "metro", lines: [], nextId: 0, next: now };
		const plan = improveDraft(current.lines, current.nextId);
		if (now < current.next || plan.tries < (current.nextId < firstLines ? firstAttempts : attempts)) return null;
		let lines = current.lines.filter((line) => !isGone(line, now));
		if (plan.best) lines = [...lines, lineOf(plan.best, lines, current.nextId, now + lead)];
		// The oldest makes room. Also when there's no way through for a new one, so the map never stands still.
		const crowd = averageCoverage(lines);
		const isFull = crowd > fullness || (!plan.best && crowd > fullness * 0.6);
		const oldest = lines.find(({ leave, start }) => leave === null && now > start + shortestStay);
		if (isFull && oldest)
			lines = lines.map((line) => (line === oldest ? { ...line, leave: Math.round(now + lead) } : line));
		const wait = isFull ? random(interval.min, interval.max) : plan.best ? fillInterval : fillInterval * 3;
		return { pattern: "metro", lines, nextId: current.nextId + 1, next: now + wait };
	},

	draw({ lines }, now, view) {
		const { bounds } = layout;
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		context.translate(-bounds.x, -bounds.y); // lines are in absolute coordinates
		context.lineJoin = "round";

		for (const line of lines) {
			const shape = shapeOf(line);
			const { head, tail } = endsOf(line, now);
			if (head <= 0 || tail >= shape.length) continue;
			context.beginPath();
			trace(context, shape, tail, head);
			context.lineCap = "butt";
			context.strokeStyle = colors.base;
			context.lineWidth = lineWidth + outline * 2;
			context.stroke();
			context.lineCap = "round";
			context.strokeStyle = colors[line.color];
			context.lineWidth = lineWidth;
			context.stroke();
			context.lineCap = "butt";
			context.strokeStyle =
				line.color === "lightest" || line.color === "lighter" ? colors.darkest : colors.lightest;
			context.lineWidth = cars.width;
			context.lineCap = "round";
			context.beginPath();
			traceTrains(context, line, shape, now);
			context.stroke();
		}
		drawDots(context, dotsOf(lines, now), colors);
	},
};
