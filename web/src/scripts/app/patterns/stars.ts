// Islamic star patterns, made the way craftsmen did (the Hankin method, or polygons in contact): from the middle of
// every edge of a tiling, two lines set off at the same angle. Where they meet, they form stars.
// The angle slowly drifts, so stars sharpen and open. The tiling below them, which is never drawn, changes too.
// All tilings come from one triangle that is mirrored in its sides until it fills the screen, with one point in it.
// The point is a corner of the tiling, and moving it turns squares into octagons, or hexagons into dodecagons.
// Changes spread from the middle outwards. Now and then a pattern with another symmetry grows from the middle.
// Every screen shows its own pattern around its own middle.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Range = { min: number; max: number };
type Point = { x: number; y: number };
// How far the corner of the tiling is from each side of the triangle, relative to each other.
type Place = [number, number, number];
type Move<T> = { from: T; to: T; start: number; duration: number }; // times in ms, start in server time
type Layer = {
	symmetry: "square" | "hexagon";
	place: Move<Place>;
	start: number; // when it starts to grow from the middle, in server time (ms)
};
type Stars = {
	pattern: "stars";
	layers: Layer[]; // the last one covers the ones before it
	angle: Move<number>; // between an edge and the lines from its middle, in degrees
	turn: Move<number>; // of everything around the middle, in degrees
	zoom: Move<number>;
	band: Move<number>; // width, see below
	nextLayer: number; // when to choose another symmetry, in server time (ms)
};

// The triangle's corners, in spacings. A star forms around each of them. The first one is in the middle of the screen.
const symmetries = {
	square: {
		spacing: 300, // between the middles of the largest stars, in CSS pixels
		folds: 4, // how many times the pattern repeats around the first corner
		corners: [
			{ x: 0, y: 0 },
			{ x: 0.5, y: 0 },
			{ x: 0.5, y: 0.5 },
		],
	},
	hexagon: {
		spacing: 380,
		folds: 6,
		corners: [
			{ x: 0, y: 0 },
			{ x: 0.5, y: 0 },
			{ x: 0.5, y: 0.5 / Math.sqrt(3) },
		],
	},
};
// Where all edges of the tiling are equally long, so it has only regular polygons. The largest ones are the most likely.
const places: Place[] = [
	[1, 1, 1],
	[1, 1, 1],
	[1, 1, 0],
	[1, 1, 0],
	[1, 0, 1],
	[0, 1, 1],
	[0, 1, 0],
	[1, 0, 0],
];

const angles = { min: 34, max: 74 };
const zooms = { min: 0.85, max: 1.25 };
const bands = { min: 9, max: 24 }; // CSS pixels
const outline = 4; // dark line on both sides of a band, in CSS pixels
// At short edges, bands are thinner and the points of stars are blunter, so they're gone before the edge is.
// For half the length of an edge, in CSS pixels.
const edgeGrowth = { none: 13, full: 33 };
const innerStar = 0.5; // size of the star inside every star, as a part of it
// Bands are a bit longer than their outlines, or a thin line shows between two pieces. In CSS pixels.
const seam = 1;
const placing = { min: 11_000, max: 18_000 }; // how long each kind of change takes (ms)
const angling = { min: 8000, max: 16_000 };
const turning = { min: 20_000, max: 40_000 };
const turnSpeed = { min: 0.8, max: 1.8 }; // degrees per second, on average
const rest = { min: 3000, max: 9000 }; // how long a tiling stays (ms), while the angle still changes
const pause = { min: 600, max: 2500 }; // between changes (ms). Also gives every screen time to receive the next one
const lag = 3; // how much later everything happens for every pixel from the middle (ms)
const maxLag = 2400; // ms
const layerInterval = { min: 60_000, max: 110_000 }; // between symmetries (ms)
const pointLength = 1.25; // how far the points of a growing layer stick out, as a factor
const growSpeed = 55; // of a new layer, in pixels per second

const surface = createSurface();
// Where a growing layer is drawn before it's cut out. Clipping every shape instead is much slower.
const cutout = document.createElement("canvas").getContext("2d")!;

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const progressOf = ({ start, duration }: Move<unknown>, time: number) => ease((time - start) / duration);
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const mixPoints = (a: Point, b: Point, amount: number) => ({ x: mix(a.x, b.x, amount), y: mix(a.y, b.y, amount) });
const valueAt = (move: Move<number>, time: number) => mix(move.from, move.to, progressOf(move, time));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// A change is only over once it has reached the edges too.
const isOver = ({ start, duration }: Move<unknown>, now: number) => now >= start + duration + maxLag;

function moveTo<T>(from: T, to: T, now: number, duration: Range, wait: Range = pause): Move<T> {
	return { from, to, start: now + random(wait.min, wait.max), duration: random(duration.min, duration.max) };
}

// Somewhere clearly different within the range.
function randomFar(from: number, { min, max }: Range) {
	let to;
	do to = random(min, max);
	while (Math.abs(to - from) < (max - min) / 3);
	return to;
}

function nextPlace(from: Place, now: number) {
	const others = places.filter((place) => place.join() !== from.join());
	return moveTo(from, others[Math.floor(Math.random() * others.length)], now, placing, rest);
}

function nextTurn(from: number, now: number) {
	const duration = random(turning.min, turning.max);
	const side = Math.random() < 0.5 ? -1 : 1;
	const to = from + (side * random(turnSpeed.min, turnSpeed.max) * duration) / 1000;
	return { from, to, start: now + pause.min, duration };
}

const newLayer = (symmetry: Layer["symmetry"], now: number, start: number): Layer => ({
	symmetry,
	place: nextPlace([1, 1, 1], now),
	start,
});

const nextLayerTime = (now: number) => now + random(layerInterval.min, layerInterval.max);

// From the middle to the corner of the largest screen.
const furthest = () => Math.max(...layout.screens.map(({ width, height }) => Math.hypot(width, height) / 2));

// --- Drawing ---

type Shape = Point[];
type Triangle = { corners: Point[]; mirrored: boolean };

// Every copy of the triangle that can be on the screen, in pixels from the middle.
function trianglesOf(symmetry: Layer["symmetry"], size: number, turn: number, { width, height }: Box): Triangle[] {
	const { folds, corners } = symmetries[symmetry];
	const step = (2 * Math.PI) / folds;
	const reach = Math.hypot(width, height) / 2;
	const count = Math.ceil(reach / size / Math.sin(step)) + 1;
	// One rosette of triangles around the first corner, which repeats across the screen.
	const rosette: Triangle[] = [];
	for (let i = 0; i < folds * 2; i++) {
		const side = i % 2 ? -1 : 1;
		const angle = turn + Math.floor(i / 2) * step;
		const [cos, sin] = [Math.cos(angle) * size, Math.sin(angle) * size];
		const place = ({ x, y }: Point) => ({ x: x * cos - side * y * sin, y: x * sin + side * y * cos });
		rosette.push({ corners: corners.map(place), mirrored: side < 0 });
	}
	const triangles: Triangle[] = [];
	for (let row = -count; row <= count; row++) {
		for (let column = -count; column <= count; column++) {
			const x = (column * Math.cos(turn) + row * Math.cos(turn + step)) * size;
			const y = (column * Math.sin(turn) + row * Math.sin(turn + step)) * size;
			for (const { corners, mirrored } of rosette) {
				const [a, b, c] = corners;
				// Leaves some room for the bands, which are wider than the triangle.
				if (Math.min(a.x, b.x, c.x) + x > width / 2 + 20 || Math.max(a.x, b.x, c.x) + x < -width / 2 - 20)
					continue;
				if (Math.min(a.y, b.y, c.y) + y > height / 2 + 20 || Math.max(a.y, b.y, c.y) + y < -height / 2 - 20)
					continue;
				triangles.push({ corners: corners.map((p) => ({ x: p.x + x, y: p.y + y })), mirrored });
			}
		}
	}
	return triangles;
}

// Where the corner of the tiling is in a triangle.
function cornerOf([a, b, c]: Point[], place: Place): Point {
	const weights = [place[0] * distance(b, c), place[1] * distance(a, c), place[2] * distance(a, b)];
	const total = weights[0] + weights[1] + weights[2];
	return {
		x: (a.x * weights[0] + b.x * weights[1] + c.x * weights[2]) / total,
		y: (a.y * weights[0] + b.y * weights[1] + c.y * weights[2]) / total,
	};
}

// The point on the line from a to b that's nearest to the given one.
function footOf(point: Point, a: Point, b: Point) {
	const along = (point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y);
	return mixPoints(a, b, along / Math.max(distance(a, b) ** 2, 1e-9));
}

// Where the lines from the middles of two edges meet, which is between the corner of the tiling and the middle of
// the star. The edges can differ in length while the tiling changes. Then the longest one counts the most, so an
// edge has no effect left by the time it's gone.
function meetingPoint(corner: Point, middle: Point, edges: Point[], angle: number) {
	const length = distance(corner, middle);
	if (length < 0.01) return middle;
	let total = 0;
	let weights = 0;
	for (const edge of edges) {
		const half = distance(corner, edge);
		const between = Math.acos(Math.min(half / length, 1)); // as the line from the middle meets the edge squarely
		total += half ** 2 * ((half * Math.sin(angle)) / Math.sin(angle + between));
		weights += half ** 2;
	}
	return mixPoints(corner, middle, total / weights / length);
}

// A straight piece of a band. The sides can go on for longer than the end of the line, each by its own length,
// and both ends too.
function strip(from: Point, to: Point, width: number, extraLeft: number, extraRight: number, longer: number): Shape {
	const length = Math.max(distance(from, to), 0.01);
	const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
	const at = (forward: number, side: number) => ({
		x: from.x + along.x * forward - along.y * side,
		y: from.y + along.y * forward + along.x * side,
	});
	return [
		at(-longer, width / 2),
		at(length + extraLeft + longer, width / 2),
		at(length + extraRight + longer, -width / 2),
		at(-longer, -width / 2),
	];
}

// Half of a band between two edges: from the middle of an edge to where it meets the other half. The end there is cut
// along the line through the middle of the star, so both halves fit together in a sharp corner.
function halfBand(edge: Point, meeting: Point, middle: Point, fullWidth: number, longer: number): Shape {
	const length = distance(edge, meeting);
	const width = Math.min(fullWidth, length); // in a star that is about to disappear
	if (width < 0.3) return [];
	const along = { x: meeting.x - edge.x, y: meeting.y - edge.y };
	const cut = { x: middle.x - meeting.x, y: middle.y - meeting.y };
	const across = cut.y * along.x - cut.x * along.y;
	const slant = across ? ((cut.x * along.x + cut.y * along.y) / across) * (width / 2) : 0;
	const extra = Math.min(Math.abs(slant), width * 2, length) * Math.sign(slant);
	return strip(edge, meeting, width, extra, -extra, longer);
}

// Draws two halves of a band as one shape where they meet at an edge. Drawing half as many shapes is a lot faster.
function join(first: Shape, second: Shape): Shape {
	if (!first.length || !second.length) return first.length ? first : second;
	const [startLeft, endLeft, endRight, startRight] = first;
	const [otherStartLeft, otherEndLeft, otherEndRight, otherStartRight] = second;
	// The second half points the other way, so its left side continues the right side of the first one. In between,
	// the wider half counts the most, as the other one is about to disappear.
	const width = distance(startLeft, startRight) ** 2;
	const otherWidth = distance(otherStartLeft, otherStartRight) ** 2;
	const amount = otherWidth / (width + otherWidth);
	return [
		mixPoints(startLeft, otherStartRight, amount),
		endLeft,
		endRight,
		mixPoints(startRight, otherStartLeft, amount),
		otherEndLeft,
		otherEndRight,
	];
}

// To find what belongs together: the same for points in the same place, despite rounding errors. The offset is there
// because places are often exactly halfway two pixels, where those errors would matter.
const keyOf = (x: number, y: number) => Math.round(x + 0.13) * 100_000 + Math.round(y + 0.13);

// One by one, because that's faster than all of them in one path.
function fill(context: CanvasRenderingContext2D, shapes: Iterable<Shape>, color: string) {
	context.fillStyle = color;
	for (const shape of shapes) {
		context.beginPath();
		for (const { x, y } of shape) context.lineTo(x, y);
		context.fill();
	}
}

// Only draws what's between two distances from the middle, as the rest is hidden by another layer.
function drawLayer(
	context: CanvasRenderingContext2D,
	layer: Layer,
	scene: Stars,
	now: number,
	view: Box,
	from: number,
	to: number,
) {
	const colors = palette(hue);
	// The light parts of stars, together for every star, so there are no thin lines between them. By the place of its
	// middle, for each of the three kinds of stars.
	const starParts = [new Map<number, Shape[]>(), new Map<number, Shape[]>(), new Map<number, Shape[]>()];
	const dark: Shape[] = []; // parts of stars on top of that
	// Bands in the order they're drawn. Those that go under another one at an edge, and those that go over it. By the
	// place of the edge, to find both halves of a band.
	const closing = { outlines: [] as Shape[], bands: [] as Shape[] }; // see below
	const under = { outlines: new Map<number, Shape>(), bands: new Map<number, Shape>() };
	const over = { outlines: new Map<number, Shape>(), bands: new Map<number, Shape>() };
	const addHalf = (halves: Map<number, Shape>, key: number, half: Shape) => {
		const other = halves.get(key);
		halves.set(key, other ? join(other, half) : half);
	};
	const zoom = valueAt(scene.zoom, now);
	const turn = (valueAt(scene.turn, now) * Math.PI) / 180;
	const band = valueAt(scene.band, now);

	const lateAt = (a: Point, b: Point) =>
		now - Math.min((Math.hypot(a.x + b.x, a.y + b.y) / 2) * (lag / zoom), maxLag);
	const placeAt = (time: number) => {
		const progress = progressOf(layer.place, time);
		return layer.place.from.map((value, i) => mix(value, layer.place.to[i], progress)) as Place;
	};

	const size = symmetries[layer.symmetry].spacing * zoom;
	for (const { corners, mirrored } of trianglesOf(layer.symmetry, size, turn, view)) {
		const away = Math.hypot(corners[0].x + corners[2].x, corners[0].y + corners[2].y) / 2;
		if (away < from - size / 2 || away > to + size / 2) continue;
		// The middles of the edges are shared with the triangle next to it, so both have to be at the same time.
		const edges = corners.map((_, i) => {
			const [a, b] = [corners[(i + 1) % 3], corners[(i + 2) % 3]];
			return footOf(cornerOf(corners, placeAt(lateAt(a, b))), a, b);
		});
		const time = lateAt(corners[0], corners[2]);
		const corner = cornerOf(corners, placeAt(time));
		const angle = (valueAt(scene.angle, time) * Math.PI) / 180;
		const growth = edges.map((edge) =>
			ease((distance(corner, edge) - edgeGrowth.none) / (edgeGrowth.full - edgeGrowth.none)),
		);
		const sides = corners.map((_, i) => {
			const [a, b] = [corners[(i + 1) % 3], corners[(i + 2) % 3]];
			return keyOf((a.x + b.x) / 2, (a.y + b.y) / 2);
		});
		corners.forEach((middle, i) => {
			const [left, right] = [(i + 1) % 3, (i + 2) % 3];
			const meeting = meetingPoint(corner, middle, [edges[left], edges[right]], angle);
			const tips: Point[] = [];
			for (const side of [left, right]) {
				const edge = edges[side];
				const width = band * growth[side];
				const border = Math.min(outline, width / 2) * 2;
				const isLight = (side === left) === mirrored;
				const base = footOf(meeting, middle, edge); // of this point of the star
				const tip = mixPoints(base, edge, growth[side]);
				// While a point disappears, a band closes the star where it was.
				if (growth[side] < 1) {
					const closed = Math.min(band * (1 - growth[side]), 2 * distance(middle, meeting));
					closing.outlines.push(strip(base, meeting, closed + 2 * Math.min(outline, closed / 2), 0, 0, 0));
					closing.bands.push(strip(base, meeting, closed, closed / 4, closed / 4, seam));
				}
				tips.push(tip);
				// Every point of a star has a light and a dark half, and the other way round in the star inside it. The
				// accent star has only one shade.
				if (i !== 1) {
					const innerTip = mixPoints(middle, tip, innerStar);
					const innerMeeting = mixPoints(middle, meeting, innerStar);
					dark.push(isLight ? [middle, innerTip, innerMeeting] : [innerTip, tip, meeting, innerMeeting]);
				}
				// Bands take turns going over and under, because two that meet lean opposite ways at their edges.
				const { outlines, bands } = isLight ? over : under;
				addHalf(outlines, sides[side], halfBand(edge, meeting, middle, width + border, 0));
				addHalf(bands, sides[side], halfBand(edge, meeting, middle, width, seam));
			}
			const key = keyOf(middle.x, middle.y);
			const part = [middle, tips[0], meeting, tips[1]];
			if (mirrored) part.reverse(); // all parts of a path have to go the same way round
			if (!starParts[i].has(key)) starParts[i].set(key, []);
			starParts[i].get(key)!.push(part);
		});
	}

	const reach = Math.hypot(view.width, view.height);
	context.fillStyle = colors.darker;
	context.fillRect(-reach, -reach, reach * 2, reach * 2);
	starParts.forEach((stars, i) => {
		context.fillStyle = i === 1 ? colors.accent : colors.lighter;
		for (const parts of stars.values()) {
			context.beginPath();
			for (const part of parts) {
				part.forEach(({ x, y }, j) => (j ? context.lineTo(x, y) : context.moveTo(x, y)));
				context.closePath();
			}
			context.fill();
		}
	});
	fill(context, dark, colors.base);
	for (const { outlines, bands } of [closing, under, over]) {
		fill(context, outlines.values(), colors.darkest);
		fill(context, bands.values(), colors.lightest);
	}
}

// The outline of a new layer while it grows: a star with as many points as the pattern in it.
function growingStar(folds: number, radius: number, turn: number) {
	const path = new Path2D();
	const count = folds * 4;
	for (let i = 0; i < count; i++) {
		const length = i % 2 ? radius : radius * pointLength;
		const angle = turn + (i * 2 * Math.PI) / count;
		path.lineTo(Math.cos(angle) * length, Math.sin(angle) * length);
	}
	path.closePath();
	return path;
}

function draw(scene: Stars, now: number, view: Box) {
	const context = surface.begin(view);
	const colors = palette(hue);
	background.fillColor = new paper.Color(colors.darker);
	context.save();
	context.translate(view.x + view.width / 2, view.y + view.height / 2);
	const reach = Math.hypot(view.width, view.height) / 2;
	const turn = (valueAt(scene.turn, now) * Math.PI) / 180;
	const radii = scene.layers.map(({ start }) => ((now - start) / 1000) * growSpeed);
	scene.layers.forEach((layer, i) => {
		const radius = radii[i];
		const covered = radii[i + 1] ?? 0; // by the next layer
		if (radius <= 0 || covered >= reach) return;
		if (radius >= reach) return drawLayer(context, layer, scene, now, view, covered, Infinity);
		const star = growingStar(symmetries[layer.symmetry].folds, radius, turn);
		context.lineJoin = "round";
		context.strokeStyle = colors.darkest;
		context.lineWidth = 24;
		context.stroke(star);
		const { width, height } = context.canvas;
		if (cutout.canvas.width !== width || cutout.canvas.height !== height)
			Object.assign(cutout.canvas, { width, height });
		cutout.setTransform(context.getTransform());
		drawLayer(cutout, layer, scene, now, view, covered, radius * pointLength);
		cutout.globalCompositeOperation = "destination-in";
		cutout.fill(star);
		cutout.globalCompositeOperation = "source-over";
		context.save();
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.drawImage(cutout.canvas, 0, 0);
		context.restore();
	});
	context.restore();
}

export const stars: Pattern<Stars> = {
	name: "stars",
	items: surface.items,

	next(current, now) {
		if (!current) {
			const symmetry = Math.random() < 0.5 ? "square" : "hexagon";
			const angle = random(45, 65);
			return {
				pattern: "stars",
				layers: [newLayer(symmetry, now, now - 60_000)], // already covers the screen
				angle: moveTo(angle, randomFar(angle, angles), now, angling),
				turn: nextTurn(0, now),
				zoom: moveTo(1, randomFar(1, zooms), now, turning),
				band: moveTo(14, randomFar(14, bands), now, turning),
				nextLayer: nextLayerTime(now),
			};
		}
		const { layers, angle, turn, zoom, band } = current;
		const top = layers[layers.length - 1];
		if (now >= current.nextLayer) {
			const symmetry = top.symmetry === "square" ? "hexagon" : "square";
			return {
				...current,
				layers: [...layers, newLayer(symmetry, now, now + pause.min)],
				nextLayer: nextLayerTime(now),
			};
		}
		if (layers.length > 1 && (now - top.start) * growSpeed > (furthest() + 50) * 1000)
			return { ...current, layers: [top] };
		const finished = layers.findIndex(({ place }) => isOver(place, now));
		if (finished >= 0) {
			const change = (layer: Layer) => ({ ...layer, place: nextPlace(layer.place.to, now) });
			return { ...current, layers: layers.map((layer, i) => (i === finished ? change(layer) : layer)) };
		}
		if (isOver(angle, now))
			return { ...current, angle: moveTo(angle.to, randomFar(angle.to, angles), now, angling) };
		if (now >= turn.start + turn.duration) return { ...current, turn: nextTurn(turn.to, now) };
		if (isOver(zoom, now)) return { ...current, zoom: moveTo(zoom.to, randomFar(zoom.to, zooms), now, turning) };
		if (isOver(band, now)) return { ...current, band: moveTo(band.to, randomFar(band.to, bands), now, turning) };
		return null;
	},

	draw,
};
