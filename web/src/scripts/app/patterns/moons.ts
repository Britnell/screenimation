// A grid of moons that fills the screen, all waxing and waning forever at about the same speed. Only how far along
// each one is differs. Neighbours are always close to each other, so together they show one large, clear shape: diagonal
// waves, arrows, rings, diamonds, a spiral or lava, which travels as the moons change.
// Every shape stays for a bit and then turns into another one. Every moon gets there by running faster or slower for a
// while, whichever is shorter, so it's never more than half a cycle away.
// All moons turn around the same axis, which very slowly turns. As in arms, it slowly tilts across and down: moons
// towards the edges are slightly ahead or behind the middle one. The grid itself slowly skews in the same way,
// but it's straight while it shows diamonds.
// Only the lit part is drawn: the dark part is the same colour as the background, so moons disappear into it.
// Around new moon a thin outline grows in and out, so the light moves from one edge to the other instead of jumping.
// A few moons light up in the accent colour. They change colour when they're new, so nobody can see it happen.
// The outline never has the accent colour, or it would give the change away.
// Every group of screens shows one grid around its middle, and each screen draws the part it covers.
import paper from "paper";
import { palette, random } from "../../color";
import { background, groups, hue, moonSize, type Box, type Pattern } from "../canvas";
import { continueDrift, driftAt, ease, firstDrift, gridOf, type Drift, type DriftOptions, type Skew } from "../drift";
import { createSurface } from "../surface";

type Wave = { height: number; length: number; shift: number }; // in cycles, in moons, and in radians

// The shape: how far ahead each moon is of the one before it, in full cycles, so 0.1 repeats every 10 moons.
type Place = { x: number; y: number }; // in moons, from the middle
type Look = {
	shape: string; // its name, so the next one is different
	across: number;
	down: number;
	sides: number; // from the vertical centre line to either side. Together with down it makes arrows
	round: number; // from the middle outwards, in circles
	oval: { ratio: number; angle: number } | null; // makes the circles this much longer than wide, in this direction (radians)
	diamond: number; // the same, but in diamonds
	spiral: number; // 1 or -1 for a spiral that way round, or 0
	lava: { peaks: Place[]; troughs: Place[] } | null; // peaks are full when it starts to appear, and troughs are new
	wave: Wave | null; // bends the lines of across and down
	turn: number; // how far the lines or the diamonds turn around the middle while showing, in radians. Negative is the other way
	start: number; // when it starts to appear, in server time (ms)
};
type Moons = {
	pattern: "moons";
	from: Look;
	to: Look;
	start: number; // of the change, in server time (ms)
	turning: number; // which way the axis turns: 1 or -1
	tilt: Drift; // how far the axis is ahead at the right and bottom edges of the largest group, in degrees. As far behind at the others
	skew: Drift; // of the grid
};

const cycle = 11_000; // from new moon to new moon (ms)
const size = 0.46; // radius, as a fraction of the spacing. Half would touch
const outline = {
	width: 0.02, // at new moon, as a fraction of the radius
	opacity: 0.5, // so it's fainter than the lit part
	range: 0.08, // how long before and after new moon it's there, in cycles. With more, it's also around thicker crescents
};
const spacingRange = { min: 72, max: 110 }; // CSS pixels, at the largest size. Smaller sizes only zoom out
const hold = 14_000; // how long a shape stays (ms). Also gives every screen time to receive the next one
const change = 14_000; // how long it takes to turn into the next (ms). Moons run at 0.4 to 1.6 times their speed. With 9 seconds, some would almost stop
const breath = 4 * 60_000; // for the spacing to go from the smallest to the largest and back (ms)
// Cycles per moon. With less, a whole phone is light or dark at once. With more, neighbours differ so much that it
// looks like noise.
const gradient = { min: 0.07, max: 0.12 };
// The wave runs along the diagonal lines, so they all bend in the same way and stay equally wide.
const bend = {
	steepness: { min: 0.25, max: 0.42 }, // where it's steepest. With more, lines get visibly thinner there
	length: { min: 12, max: 18 }, // in moons. A phone shows about 4 by 9 at the largest size
};
const diagonalTurn = (10 * Math.PI) / 180; // while it's showing, in radians
const showing = change + hold + change; // from when a shape starts to appear until it's gone (ms)
const diamondTurn = ((Math.PI / 2) * showing) / 36_000; // the same for diamonds: a quarter turn every 36 seconds
const ovalRatio = { min: 1.15, max: 1.4 }; // of the rings, length to width. With more, they're visibly thinner on the long sides
const lava = {
	fewest: 4, // peaks, and as many troughs
	area: 65, // moons for each peak or trough, so larger screens get more. With fewer, they're closer together
	margin: 3, // how far outside the screens they can be, in moons
	// How far peaks are from the top and troughs from the bottom, as a fraction of the height.
	near: { min: 0, max: 0.4 }, // most of them
	far: { min: 0.45, max: 0.6 }, // at least one peak and one trough, so the line between them is never straight
	perFar: 4, // one in this many is far
	back: 8, // how far behind a near one it's the opposite again, in moons
	tries: 12, // for each one, to find a place far from the others. With more, they're spaced more evenly
	gradient: 0.11, // cycles per moon, straight from a peak to a trough. With less, a whole phone is light or dark at once
	softness: 2, // how smoothly neighbouring peaks or troughs flow together, in moons
};
const maxSameness = 0.55; // how much all moons of a screen can be alike, from 0 (every phase as common) to 1 (all the same)
const accentChance = 0.03; // for each moon, every cycle

const axisTurn = 8 * 60_000; // for the axis to go all the way round (ms)
const tilting: DriftOptions = {
	size: { min: 5, max: 15 }, // degrees. x and y add up in the corners
	smallBias: 1,
	levelChance: 0.25,
	speed: 0.00025, // from level to 15 degrees takes a minute
	pause: { min: 6000, max: 12_000 },
};
const skewing: DriftOptions = {
	size: { min: 0.03, max: 0.15 }, // spacings per row or column. With more, it's harder to see the shapes
	smallBias: 1,
	levelChance: 0.25,
	speed: 0.000003, // from straight to the most takes 50 seconds
	pause: { min: 6000, max: 12_000 },
};

const surface = createSurface();

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const either = () => (Math.random() < 0.5 ? -1 : 1);
const pick = <T>(options: T[]) => options[Math.floor(Math.random() * options.length)];

// Peaks towards the top and troughs towards the bottom, far enough apart, and also a bit outside of the largest group.
function randomLava(spacing: number) {
	const halfWidth = Math.max(...groups.map(({ bounds }) => bounds.width)) / 2 / spacing;
	const halfHeight = Math.max(...groups.map(({ bounds }) => bounds.height)) / 2 / spacing + lava.margin;
	const area = 4 * (halfWidth + lava.margin) * halfHeight;
	const count = Math.max(lava.fewest, Math.round(area / lava.area / 2));
	const farCount = Math.floor(count / lava.perFar);
	const peaks: Place[] = [];
	const troughs: Place[] = [];
	const roomAt = ({ x, y }: Place, places: Place[]) =>
		Math.min(...places.map((other) => Math.hypot(x - other.x, y - other.y)));
	// The far ones go first, while there's still room to keep them apart. They're never outside.
	for (let i = 0; i < 2 * count; i++) {
		const isFar = i < 2 * farCount;
		const reach = isFar ? lava.far : lava.near;
		const widest = isFar ? halfWidth * 0.8 : halfWidth + lava.margin;
		const [places, side] = i % 2 ? [troughs, 1] : [peaks, -1];
		const options = Array.from({ length: lava.tries }, () => ({
			x: random(-widest, widest),
			y: side * halfHeight * (1 - 2 * random(reach.min, reach.max)),
		}));
		const all = [...peaks, ...troughs];
		places.push(options.reduce((best, option) => (roomAt(option, all) > roomAt(best, all) ? option : best)));
	}
	// Behind the near ones, towards the edge, it fades back to the opposite. Not where that would cut into another one.
	const behind = (places: Place[], side: number) =>
		places
			.slice(farCount)
			.map(({ x, y }) => ({ x, y: y + side * lava.back }))
			.filter((place) => roomAt(place, places) > lava.back * 0.8);
	return { peaks: [...peaks, ...behind(troughs, 1)], troughs: [...troughs, ...behind(peaks, -1)] };
}

// One of every shape, in the order that they're shown, round and round. Similar ones are never next to each other: rings
// are far from diamonds and the spiral, and arrows from diamonds and diagonal. Only one shape at a time, as several on
// top of each other look like noise.
function randomLooks(start: number): Look[] {
	const none = {
		across: 0,
		down: 0,
		sides: 0,
		round: 0,
		oval: null,
		diamond: 0,
		spiral: 0,
		lava: null,
		wave: null,
		turn: 0,
		start,
	};
	const amount = random(gradient.min, gradient.max) * either();
	const slope = random(Math.PI / 6, Math.PI / 3); // of diagonal bands and arrows
	const [level, steep] = [Math.cos(slope) * amount * either(), Math.sin(slope) * amount];
	const length = random(bend.length.min, bend.length.max);
	const height = (random(bend.steepness.min, bend.steepness.max) * length * Math.abs(amount)) / (2 * Math.PI);
	const wave = { height, length, shift: random(0, 2 * Math.PI) };
	const oval = { ratio: random(ovalRatio.min, ovalRatio.max), angle: random(0, Math.PI) };
	return [
		{ ...none, shape: "diagonal", across: level, down: steep, wave, turn: diagonalTurn * either() },
		{ ...none, shape: "rings", round: amount, oval },
		{ ...none, shape: "arrows", sides: level, down: steep },
		{ ...none, shape: "lava", lava: randomLava(spacingAt(start)) },
		{ ...none, shape: "diamonds", diamond: amount, turn: diamondTurn * either() },
		{ ...none, shape: "spiral", round: amount, spiral: either() },
	];
}

// The part of the shape that can turn, which is the lines and the diamonds, after turning around the middle by this angle.
function turnableAt({ across, down, diamond, wave }: Look, angle: number, column: number, row: number) {
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const x = column * cos + row * sin;
	const y = row * cos - column * sin;
	const ahead = across * x + down * y + diamond * (Math.abs(x) + Math.abs(y));
	if (!wave) return ahead;
	const along = (across * y - down * x) / Math.hypot(across, down); // how far along the line, in moons
	return ahead + wave.height * Math.sin((along / wave.length) * 2 * Math.PI + wave.shift);
}

// How far it is from the middle, in moons. In an oval, less along its length and more across it.
function distanceFromMiddle({ oval }: Look, column: number, row: number) {
	if (!oval) return Math.hypot(column, row);
	const [cos, sin] = [Math.cos(oval.angle), Math.sin(oval.angle)];
	const stretch = Math.sqrt(oval.ratio);
	return Math.hypot((column * cos + row * sin) / stretch, (row * cos - column * sin) * stretch);
}

// About how far the nearest of these places is, in moons. Smooth everywhere, also halfway between two of them.
function distanceTo(places: Place[], column: number, row: number) {
	let sum = 0;
	for (const { x, y } of places) sum += Math.exp(-Math.hypot(column - x, row - y, 2) / lava.softness);
	return -lava.softness * Math.log(sum);
}

// A steady slope from every peak to the troughs around it, so there are no flat areas or hard edges.
function lavaAt({ lava: places, start }: Look, column: number, row: number) {
	if (!places) return 0;
	const slope = distanceTo(places.troughs, column, row) - distanceTo(places.peaks, column, row);
	// On the way from a peak to a trough, one distance grows while the other shrinks, so it counts twice.
	return 0.25 + (lava.gradient * slope) / 2 - start / cycle;
}

// How far ahead a moon is, in cycles, from 0 up to 1. This is the whole shape, before it turns. It only depends on the
// place in the grid, so it stays the same while the grid skews.
function aheadAt(look: Look, column: number, row: number) {
	const { sides, round, spiral } = look;
	// All the way round a spiral is exactly one cycle, so there's no cut. Its middle isn't exactly on a moon, as that
	// would have no angle.
	const turned = Math.atan2(row - 0.01, column - 0.01) / (2 * Math.PI);
	const ahead =
		turnableAt(look, 0, column, row) +
		sides * Math.abs(column) +
		round * distanceFromMiddle(look, column, row) +
		spiral * turned +
		lavaAt(look, column, row);
	return ahead - Math.floor(ahead);
}

// How much further ahead it is because the shape has turned since it started. This is never cut off to stay below 1, or
// a moon would suddenly be in another cycle, and could change colour.
function turnedAhead(look: Look, time: number, column: number, row: number) {
	if (!look.turn) return 0;
	const angle = (look.turn * (time - look.start)) / showing;
	return turnableAt(look, angle, column, row) - turnableAt(look, 0, column, row);
}

// The same while one look turns into another, from start on. Extra is how many cycles further it ends than the next look
// starts, when the shortest way passes a new moon. First is where it was when the current look started to hold.
function aheadBetween(from: Look, to: Look, start: number, time: number, column: number, row: number) {
	const [fromAhead, toAhead] = [aheadAt(from, column, row), aheadAt(to, column, row)];
	const before = (at: number) => fromAhead + turnedAhead(from, at, column, row);
	const after = (at: number) => toAhead + turnedAhead(to, at, column, row);
	// Always from the same moment, as it can't change on the way.
	const halfway = start + change / 2;
	const extra = Math.round(before(halfway) - after(halfway));
	const ahead = mix(before(time), after(time) + extra, ease((time - start) / change));
	return { first: before(start - hold), extra, ahead };
}

// Which cycle a moon is in, and how far.
function cycleAt({ from, to, start }: Moons, now: number, column: number, row: number) {
	const { first, extra, ahead } = aheadBetween(from, to, start, now, column, row);
	const cycles = now / cycle + ahead;
	const whole = Math.floor(cycles);
	// Leaves out the extra cycle from the first new moon on, when nobody can see the colour change. There's always one,
	// as holding and changing together take longer than a cycle and a half.
	const isFirst = whole <= Math.floor((start - hold) / cycle + first);
	return { count: isFirst ? whole : whole - extra, phase: cycles - whole };
}

// Between moons, in CSS pixels. Slowly goes back and forth.
const spacingAt = (now: number) =>
	(mix(spacingRange.min, spacingRange.max, (1 - Math.cos(((now % breath) / breath) * 2 * Math.PI)) / 2) * moonSize) /
	spacingRange.max;

// How skewed the grid is. It straightens while diamonds appear and skews again while they disappear, as it would stretch
// them into rectangles.
function skewAt({ from, to, start, skew }: Moons, now: number): Skew {
	const amountOf = ({ shape }: Look) => (shape === "diamonds" ? 0 : 1);
	const amount = mix(amountOf(from), amountOf(to), ease((now - start) / change));
	const { x, y } = driftAt(skew, now);
	return { x: x * amount, y: y * amount };
}

// The moons that a screen can see, also those up to extra outside of it. Their x and y are from the middle of the
// screen. Everything is in spacings, except the view.
const moonsIn = (view: Box, spacing: number, skew: Skew, extra = 0) =>
	gridOf(view.width / 2 / spacing + extra, view.height / 2 / spacing + extra, skew, {
		x: -(view.x + view.width / 2) / spacing,
		y: -(view.y + view.height / 2) / spacing,
	});

// Whether some screen would be mostly light or dark at once, halfway or once it's there.
function isTooSame(from: Look, to: Look, start: number, spacing: number) {
	const screens = groups.flatMap((group) => group.screens);
	return screens.some((screen) => {
		const places = moonsIn(screen, spacing, { x: 0, y: 0 });
		return [0.5, 1].some((progress) => {
			let [x, y] = [0, 0];
			for (const { column, row } of places) {
				const angle = aheadBetween(from, to, start, start + change * progress, column, row).ahead * 2 * Math.PI;
				x += Math.cos(angle);
				y += Math.sin(angle);
			}
			return Math.hypot(x, y) / places.length > maxSameness;
		});
	});
}

// The shape after or before this one, in their order.
function shapeNextTo(shape: string, direction: 1 | -1, now: number) {
	const shapes = randomLooks(now).map((look) => look.shape);
	return shapes[(shapes.indexOf(shape) + direction + shapes.length) % shapes.length];
}

// A look with this shape, or any shape, that the current one can turn into well, or just one if there's none.
// It starts to appear at start.
function nextLook(from: Look | null, now: number, start: number, shape?: string): Look {
	const looks = Array.from({ length: 40 }, () =>
		pick(randomLooks(start).filter((look) => !shape || look.shape === shape)),
	);
	return looks.find((look) => !isTooSame(from ?? look, look, start, spacingAt(now))) ?? looks[0];
}

// Shows this look for a while, and then turns it into the next shape.
function changeFrom(from: Look, now: number) {
	const start = now + hold;
	return { from, to: nextLook(from, now, start, shapeNextTo(from.shape, 1, now)), start };
}

// Logs the shape whenever it starts or stops changing, to see which one is which.
let logged = "";
function logShape({ from, to, start }: Moons, now: number) {
	const text = now < start ? from.shape : now >= start + change ? to.shape : `${from.shape} → ${to.shape}`;
	if (text === logged) return;
	logged = text;
	console.log(`moons: ${text}`);
}

// Always the same number from 0 to 1 for the same input. Every screen gets the same without sending it.
function hash(a: number, b: number, c: number) {
	let value = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
	value = Math.imul(value ^ (value >>> 13), 1103515245);
	return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

// Adds the lit part of a moon to the path. The phase goes from 0 (new) through 0.5 (full) to 1 (new again).
function addLitPart(
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	radius: number,
	phase: number,
	tilt: number,
) {
	// The outer edge is half a circle. The inner one is half an ellipse, which is how a circle on a ball looks from
	// the side: it goes from one edge at new, through a straight line at half, to the other edge at full.
	const facing = tilt + (phase < 0.5 ? 0 : Math.PI);
	const inner = Math.cos(phase * 2 * Math.PI);
	const top = facing - Math.PI / 2;
	context.moveTo(x + Math.cos(top) * radius, y + Math.sin(top) * radius);
	context.arc(x, y, radius, top, facing + Math.PI / 2);
	context.ellipse(x, y, Math.abs(inner) * radius, radius, facing, Math.PI / 2, -Math.PI / 2, inner > 0);
}

// Adds the outline of a moon to the path, if it's close enough to new. It's thickest at new.
function addOutline(context: CanvasRenderingContext2D, x: number, y: number, radius: number, phase: number) {
	const width = outline.width * radius * ease(1 - Math.min(phase, 1 - phase) / outline.range);
	if (width <= 0) return;
	// A ring: the inner circle goes the other way round, which leaves it empty.
	context.moveTo(x + radius, y);
	context.arc(x, y, radius, 0, 2 * Math.PI);
	context.moveTo(x + radius - width, y);
	context.arc(x, y, radius - width, 0, 2 * Math.PI, true);
}

export const moons: Pattern<Moons> = {
	name: "moons",
	items: surface.items,
	grouped: true,

	next(current, now) {
		if (!current) {
			return {
				pattern: "moons",
				...changeFrom(nextLook(null, now, now), now),
				turning: either(),
				tilt: firstDrift(now, tilting),
				skew: firstDrift(now, skewing),
			};
		}
		const tilt = continueDrift(current.tilt, now, tilting);
		const skew = continueDrift(current.skew, now, skewing);
		if (tilt !== current.tilt || skew !== current.skew) return { ...current, tilt, skew };
		if (now < current.start + change) return null;
		return { ...current, ...changeFrom(current.to, now) };
	},

	// Through all shapes in order, in both directions.
	step(current, now, direction) {
		const { shape } = now < current.start + change / 2 ? current.from : current.to;
		return { ...current, ...changeFrom(nextLook(null, now, now, shapeNextTo(shape, direction, now)), now) };
	},

	draw(scene, now, view) {
		logShape(scene, now);
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.darkest);
		const context = surface.begin(view);
		const spacing = spacingAt(now);
		const radius = size * spacing;
		// Of the largest group, so the picture is the same in all of them.
		const halfWidth = Math.max(...groups.map(({ bounds }) => bounds.width)) / 2;
		const halfHeight = Math.max(...groups.map(({ bounds }) => bounds.height)) / 2;
		// Within one turn, as canvas functions aren't precise enough for the huge angles that the clock would give.
		const axis = (scene.turning * (now % axisTurn) * 360) / axisTurn;
		const tilt = driftAt(scene.tilt, now);

		const lit: number[][] = [];
		const litAccent: number[][] = [];
		for (const { column, row, x, y } of moonsIn(view, spacing, skewAt(scene, now), size)) {
			const { count, phase } = cycleAt(scene, now, column, row);
			const middleX = view.x + view.width / 2 + x * spacing;
			const middleY = view.y + view.height / 2 + y * spacing;
			const angle = axis + (tilt.x * middleX) / halfWidth + (tilt.y * middleY) / halfHeight;
			const isAccent = hash(column, row, count) < accentChance;
			(isAccent ? litAccent : lit).push([middleX, middleY, phase, (angle * Math.PI) / 180]);
		}
		// Below the lit parts, so an accent crescent stays whole.
		context.beginPath();
		for (const [x, y, phase] of [...lit, ...litAccent]) addOutline(context, x, y, radius, phase);
		context.fillStyle = colors.lightest;
		context.globalAlpha = outline.opacity;
		context.fill();
		context.globalAlpha = 1;
		for (const [moons, color] of [
			[lit, colors.lightest],
			[litAccent, colors.accent],
		] as const) {
			context.beginPath();
			for (const [x, y, phase, tilt] of moons) addLitPart(context, x, y, radius, phase, tilt);
			context.fillStyle = color;
			context.fill();
		}
	},
};
