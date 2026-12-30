// One thick line that never crosses itself and passes through every part of the screen: a space-filling curve.
// It follows a large Moore curve (a Hilbert curve that closes into a loop), which visits every square of a coarse grid.
// Inside every square, the line folds up into a smaller figure, such as a hairpin, an S or a comb. All squares slowly
// refold into the next figure, the ones in the middle first. As the line gets longer it also gets thinner, so it covers
// about the same share of the screen and never touches itself. Meanwhile, bands of colour crawl along it.
// The view very slowly wanders over the curve, so it keeps passing new parts.
// Every group of screens shows the same curve around its own middle, and each screen draws the part it covers.
import paper from "paper";
import { palette, random } from "../../color";
import { background, foldSize, groups, hue, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
type Band = { color: "darkest" | "darker" | "base" | "lighter" | "lightest" | "accent"; length: number }; // length in squares
type Pan = { from: Point; to: Point; start: number; duration: number }; // times in ms, start in server time
type Hilbert = {
	pattern: "hilbert";
	from: string; // names of figures
	to: string;
	start: number; // of refolding in the middle, in server time (ms)
	duration: number; // ms
	bands: Band[]; // along the line, over and over
	speed: number; // of the bands, in squares per second
	pan: Pan; // which part of the curve is in the middle of the group, in pixels from its own middle
};

// Of the coarse grid, in CSS pixels before zooming. All other distances are for that size too, as the size setting only
// zooms out.
const squareSize = 144;
const order = 6; // the coarse grid has 2 ** order squares across. Enough for groups up to 3700 CSS pixels wide at the smallest size
const lineWidth = 0.7; // as a fraction of the distance between two parts of the line
const pause = { min: 1500, max: 4000 }; // between figures (ms). Also gives every screen time to receive the next one
const folding = { min: 8000, max: 13_000 }; // ms
const mostLag = 7; // how much later a square refolds for every pixel from the middle (ms). Less in large groups
const maxLag = 6000; // for the corners of the largest group (ms)
const panSpeed = 12; // on average, in pixels per second
const panRange = 900; // the furthest it goes to any side, in pixels. Less in large groups, or they would see the curve end
const speeds = { min: 0.18, max: 0.3 };

// The line through one square, on its own small grid. All start in the top left corner and end in the top right one,
// so any figure connects to the squares before and after it.
type Figure = { size: number; points: number[][] };
const figure = (size: number, columns: string): Figure => ({
	size,
	points: columns.split(" ").map((point) => [Number(point[0]), Number(point[1])]),
});
const figures: Record<string, Figure> = {
	dot: figure(1, "00"),
	hairpin: figure(2, "00 01 11 10"),
	snake: figure(3, "00 10 11 01 02 12 22 21 20"),
	hook: figure(3, "00 01 02 12 22 21 11 10 20"),
	hilbert: figure(4, "00 10 11 01 02 03 13 12 22 23 33 32 31 21 20 30"),
	comb: figure(4, "00 01 02 03 13 12 11 10 20 21 22 23 33 32 31 30"),
};

// Which figures can turn into each other, in both directions. With other pairs, parts of the line would run into each
// other on the way, so those go through a figure in between.
// Narrowing is how much thinner the line gets halfway, as a fraction, where its parts come closer together there.
const refolds = [
	{ pair: ["dot", "hairpin"], narrowing: 0.1 },
	{ pair: ["hairpin", "snake"], narrowing: 0.1 },
	{ pair: ["hairpin", "hook"], narrowing: 0.1 },
	{ pair: ["hairpin", "hilbert"], narrowing: 0.15 },
	{ pair: ["snake", "hook"], narrowing: 0.2 },
	{ pair: ["hilbert", "comb"], narrowing: 0.3 },
];
const widthLead = 0.45; // how much earlier than the folds the line gets thinner, or later it gets thicker, as a fraction

const samples = 32; // points along the line in every square
const smallestStep = 0.001; // along the line, in squares. Keeps rounding errors from getting stuck at the end of a band

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const between = (a: Point, b: Point, amount: number) => ({ x: mix(a.x, b.x, amount), y: mix(a.y, b.y, amount) });

// Every square of a Moore curve in order. Follows the usual rewriting rules: F is a step, + and - are turns.
function mooreCurve(order: number): Point[] {
	let rules = "LFL+F+LFL";
	for (let i = 1; i < order; i++)
		rules = rules.replace(/[LR]/g, (letter) => (letter === "L" ? "-RF+LFL+FR-" : "+LF-RFR-FL+"));
	const points = [{ x: 0, y: 0 }];
	let [stepX, stepY] = [0, -1];
	for (const letter of rules) {
		if (letter === "+") [stepX, stepY] = [-stepY, stepX];
		if (letter === "-") [stepX, stepY] = [stepY, -stepX];
		if (letter !== "F") continue;
		const { x, y } = points[points.length - 1];
		points.push({ x: x + stepX, y: y + stepY });
	}
	const [left, top] = [Math.min(...points.map(({ x }) => x)), Math.min(...points.map(({ y }) => y))];
	return points.map(({ x, y }) => ({ x: x - left, y: y - top }));
}

// The squares of the coarse grid in the order of the line. Across and down are the directions of its figure, which
// depend on the corners where the line comes in and goes out. Those are the first and last of four smaller squares.
type Square = { x: number; y: number; across: Point; down: Point };
const squares: Square[] = [];
const finer = mooreCurve(order + 1);
for (let i = 0; i < finer.length; i += 4) {
	const [first, second, , last] = finer.slice(i, i + 4);
	squares.push({
		x: (Math.floor(first.x / 2) + 0.5 - 2 ** (order - 1)) * squareSize,
		y: (Math.floor(first.y / 2) + 0.5 - 2 ** (order - 1)) * squareSize,
		across: { x: last.x - first.x, y: last.y - first.y },
		down: { x: second.x - first.x, y: second.y - first.y },
	});
}

// Points along the line through a square, evenly spread over the parts of its figure. Corners are rounded: the line
// goes from halfway one small square to halfway the next, and bends towards the middle of the one in between.
// Never changes, so it's kept once a square has been visible.
const lineCache = new Map<string, Point[]>();
function lineThrough(index: number, name: string): Point[] {
	const key = `${index} ${name}`;
	const cached = lineCache.get(key);
	if (cached) return cached;
	const middles = [
		middlesOf(squares[(index || squares.length) - 1], name).pop()!,
		...middlesOf(squares[index], name),
		middlesOf(squares[(index + 1) % squares.length], name)[0],
	];
	const parts = middles.length - 2;
	const line = Array.from({ length: samples }, (_, i) => {
		const along = ((i + 0.5) / samples) * parts;
		const part = Math.floor(along);
		const [before, middle, after] = middles.slice(part, part + 3);
		const [start, end] = [between(before, middle, 0.5), between(middle, after, 0.5)];
		return between(between(start, middle, along - part), between(middle, end, along - part), along - part);
	});
	lineCache.set(key, line);
	return line;
}

// The middles of the small squares that a figure passes through, in pixels from the middle of the curve.
function middlesOf({ x, y, across, down }: Square, name: string): Point[] {
	const { size, points } = figures[name];
	return points.map(([column, row]) => {
		const right = ((column + 0.5) / size - 0.5) * squareSize;
		const below = ((row + 0.5) / size - 0.5) * squareSize;
		return { x: x + across.x * right + down.x * below, y: y + across.y * right + down.y * below };
	});
}

const widthOf = (name: string) => (lineWidth * squareSize) / figures[name].size;

// How thick the line is at any moment between two figures. It makes room before new folds appear, and only gets thicker
// once old ones have opened up.
function widthBetween(from: string, to: string, time: number) {
	const { narrowing } = refolds.find(({ pair }) => pair.includes(from) && pair.includes(to))!;
	const [before, after] = [widthOf(from), widthOf(to)];
	const stretched = time * (1 + widthLead);
	const width = mix(before, after, ease(after < before ? stretched : stretched - widthLead));
	return width * (1 - narrowing * Math.sin(clamp(time) * Math.PI) ** 2);
}

// A point of the line, with how thick the line is there.
type Vertex = Point & { width: number };

// The largest group, from its middle to its sides and corners, in pixels before zooming.
function reachOfGroups() {
	const zoom = foldSize / squareSize;
	const furthest = (distance: (bounds: Box) => number) =>
		Math.max(...groups.map(({ bounds }) => distance(bounds))) / 2 / zoom;
	return {
		x: furthest(({ width }) => width),
		y: furthest(({ height }) => height),
		corner: furthest(({ width, height }) => Math.hypot(width, height)),
	};
}

// So that refolding spreads over the whole group, however large it is.
const lagFor = (corner: number) => Math.min(mostLag, maxLag / corner);

// Every point of the line moves straight from its place in one figure to its place in the next.
function verticesOf(
	index: number,
	{ from, to, start, duration }: Hilbert,
	now: number,
	middle: Point,
	lag: number,
): Vertex[] {
	const ends = lineThrough(index, to);
	return lineThrough(index, from).map((point, i) => {
		const end = ends[i];
		const late = Math.hypot(end.x - middle.x, end.y - middle.y) * lag;
		const time = (now - start - late) / duration;
		return { ...between(point, end, ease(time)), width: widthBetween(from, to, time) };
	});
}

function draw(scene: Hilbert, now: number, view: Box) {
	const colors = palette(hue);
	background.fillColor = new paper.Color(colors.dark);
	const context = surface.begin(view);
	context.save();
	const { pan } = scene;
	const middle = between(pan.from, pan.to, ease((now - pan.start) / pan.duration));
	const zoom = foldSize / squareSize;
	context.scale(zoom, zoom);
	context.translate(-middle.x, -middle.y);
	context.lineCap = "round";

	const total = scene.bands.reduce((sum, { length }) => sum + length, 0);
	const crawled = ((now / 1000) * scene.speed) % total;
	// The band at a place along the line, and how far it still goes on.
	const bandAt = (place: number) => {
		let left = (((place - crawled) % total) + total) % total;
		for (const { color, length } of scene.bands) {
			if (left < length) return { color, rest: Math.max(length - left, smallestStep) };
			left -= length;
		}
		return { color: scene.bands[0].color, rest: scene.bands[0].length }; // only after rounding errors
	};

	// Of the part of the curve that this screen looks at.
	const viewX = middle.x + (view.x + view.width / 2) / zoom;
	const viewY = middle.y + (view.y + view.height / 2) / zoom;
	const isVisible = ({ x, y }: Square) =>
		Math.abs(x - viewX) < view.width / 2 / zoom + squareSize &&
		Math.abs(y - viewY) < view.height / 2 / zoom + squareSize;
	const lag = lagFor(reachOfGroups().corner);
	const vertices = squares.map((square, i) => (isVisible(square) ? verticesOf(i, scene, now, middle, lag) : null));

	// Goes along the line, and starts a new stroke wherever its colour or width changes.
	let color = "";
	let width = 0;
	const strokeTo = (start: Point, control: Point, end: Point, nextColor: string, nextWidth: number) => {
		if (nextColor !== color || Math.abs(nextWidth - width) > 0.3) {
			context.stroke();
			context.beginPath();
			context.moveTo(start.x, start.y);
			context.strokeStyle = color = nextColor;
			context.lineWidth = width = nextWidth;
		}
		context.quadraticCurveTo(control.x, control.y, end.x, end.y);
	};
	context.beginPath();
	vertices.forEach((own, i) => {
		if (!own) return (color = "");
		const before = vertices[(i || squares.length) - 1];
		const after = vertices[(i + 1) % squares.length];
		own.forEach((vertex, j) => {
			const previous = own[j - 1] ?? before?.[before.length - 1] ?? vertex;
			const next = own[j + 1] ?? after?.[0] ?? vertex;
			let start = between(previous, vertex, 0.5);
			let control: Point = vertex;
			const end = between(vertex, next, 0.5);
			// Split wherever another band starts.
			let place = i + j / own.length;
			let rest = 1 / own.length;
			for (;;) {
				const band = bandAt(place);
				if (band.rest >= rest) return strokeTo(start, control, end, colors[band.color], vertex.width);
				const amount = band.rest / rest;
				const firstControl = between(start, control, amount);
				control = between(control, end, amount);
				const split = between(firstControl, control, amount);
				strokeTo(start, firstControl, split, colors[band.color], vertex.width);
				start = split;
				place += band.rest;
				rest -= band.rest;
			}
		});
	});
	context.stroke();
	context.restore();
}

// Mostly the central hue. The further a colour is from it, the less there is of it.
function randomBands(): Band[] {
	const variants: Band[] = [
		{ color: "lighter", length: random(3, 5) },
		{ color: "darkest", length: random(1, 2) },
		{ color: "accent", length: random(0.8, 1.6) },
		{ color: "darker", length: random(3, 5) },
		{ color: "lightest", length: random(1, 2) },
	];
	return variants.flatMap((variant): Band[] => [{ color: "base", length: random(2.5, 5) }, variant]);
}

// Doesn't go straight back to the figure before, unless there's no other way.
function nextFigure(from: string, before: string, now: number) {
	const options = refolds.filter(({ pair }) => pair.includes(from)).map(({ pair: [a, b] }) => (a === from ? b : a));
	const others = options.filter((name) => name !== before);
	const choices = others.length ? others : options;
	return {
		from,
		to: choices[Math.floor(Math.random() * choices.length)],
		start: now + random(pause.min, pause.max),
		duration: random(folding.min, folding.max),
	};
}

function randomPlace(): Point {
	const reach = reachOfGroups();
	const halfCurve = 2 ** (order - 1) * squareSize;
	const place = (reach: number) => random(-1, 1) * Math.min(panRange, Math.max(halfCurve - reach, 0));
	return { x: place(reach.x), y: place(reach.y) };
}

function nextPan(from: Point, now: number): Pan {
	const target = randomPlace();
	const distance = Math.hypot(target.x - from.x, target.y - from.y);
	// Not all the way at once, so it changes direction more often.
	const to = between(from, target, Math.min(random(200, 500) / Math.max(distance, 1), 1));
	const length = Math.hypot(to.x - from.x, to.y - from.y);
	return { from, to, start: now + 600, duration: Math.max((length / panSpeed) * 1000, 5000) };
}

// How late the corners of the largest group are.
const latest = () => {
	const { corner } = reachOfGroups();
	return corner * lagFor(corner);
};

export const hilbert: Pattern<Hilbert> = {
	name: "hilbert",
	items: surface.items,
	grouped: true,

	next(current, now) {
		if (!current) {
			return {
				pattern: "hilbert",
				...nextFigure("dot", "", now),
				bands: randomBands(),
				speed: random(speeds.min, speeds.max),
				pan: nextPan(randomPlace(), now),
			};
		}
		const { pan } = current;
		if (now >= pan.start + pan.duration) return { ...current, pan: nextPan(pan.to, now) };
		if (now < current.start + current.duration + latest()) return null;
		return { ...current, ...nextFigure(current.to, current.from, now) };
	},

	draw,
};
