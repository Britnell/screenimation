// A grid of moons that fills the screen, all waxing and waning forever at about the same speed. Only how far along
// each one is differs. Neighbours are always close to each other, so together they show one large, clear shape: diagonal
// waves, arrows, rings, diamonds or a spiral, which travels as the moons change.
// Every shape stays for a bit and then turns into another one. Every moon gets there by running faster or slower for a
// while, whichever is shorter, so it's never more than half a cycle away.
// All moons turn around the same axis, which very slowly turns. As in arms, it slowly tilts across and down: moons
// towards the edges are slightly ahead or behind the middle one. The grid itself slowly skews in the same way.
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
type Look = {
	shape: string; // its name, so the next one is different
	across: number;
	down: number;
	sides: number; // from the vertical centre line to either side. Together with down it makes arrows
	round: number; // from the middle outwards, in circles
	diamond: number; // the same, but in diamonds
	spiral: number; // 1 or -1 for a spiral that way round, or 0
	wave: Wave | null; // bends the lines of across and down
	turn: number; // how far those lines turn around the middle while it's showing, in radians. Negative is the other way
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
const hold = 12_000; // how long a shape stays (ms). Also gives every screen time to receive the next one
const change = 9000; // how long it takes to turn into the next (ms). With less, some moons would run backwards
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

// One of every shape, in the order that the arrow keys go through. Only one shape at a time, as several on top of each
// other look like noise.
function randomLooks(start: number): Look[] {
	const none = { across: 0, down: 0, sides: 0, round: 0, diamond: 0, spiral: 0, wave: null, turn: 0, start };
	const amount = random(gradient.min, gradient.max) * either();
	const slope = random(Math.PI / 6, Math.PI / 3); // of diagonal bands and arrows
	const [level, steep] = [Math.cos(slope) * amount * either(), Math.sin(slope) * amount];
	const length = random(bend.length.min, bend.length.max);
	const height = (random(bend.steepness.min, bend.steepness.max) * length * Math.abs(amount)) / (2 * Math.PI);
	const wave = { height, length, shift: random(0, 2 * Math.PI) };
	return [
		{ ...none, shape: "diagonal", across: level, down: steep, wave, turn: diagonalTurn * either() },
		{ ...none, shape: "arrows", sides: level, down: steep },
		{ ...none, shape: "rings", round: amount },
		{ ...none, shape: "diamonds", diamond: amount },
		{ ...none, shape: "spiral", round: amount, spiral: either() },
	];
}

// The part of the shape that is made of parallel lines, after turning them around the middle by this angle.
function linesAt({ across, down, wave }: Look, angle: number, column: number, row: number) {
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const x = column * cos + row * sin;
	const y = row * cos - column * sin;
	const ahead = across * x + down * y;
	if (!wave) return ahead;
	const along = (across * y - down * x) / Math.hypot(across, down); // how far along the line, in moons
	return ahead + wave.height * Math.sin((along / wave.length) * 2 * Math.PI + wave.shift);
}

// How far ahead a moon is, in cycles, from 0 up to 1. This is the whole shape, before it turns. It only depends on the
// place in the grid, so it stays the same while the grid skews.
function aheadAt(look: Look, column: number, row: number) {
	const { sides, round, diamond, spiral } = look;
	// All the way round a spiral is exactly one cycle, so there's no cut. Its middle isn't exactly on a moon, as that
	// would have no angle.
	const turned = Math.atan2(row - 0.01, column - 0.01) / (2 * Math.PI);
	const ahead =
		linesAt(look, 0, column, row) +
		sides * Math.abs(column) +
		round * Math.hypot(column, row) +
		diamond * (Math.abs(column) + Math.abs(row)) +
		spiral * turned;
	return ahead - Math.floor(ahead);
}

// How much further ahead it is because the shape has turned since it started. This is never cut off to stay below 1, or
// a moon would suddenly be in another cycle, and could change colour.
function turnedAhead(look: Look, time: number, column: number, row: number) {
	if (!look.turn) return 0;
	const angle = (look.turn * (time - look.start)) / showing;
	return linesAt(look, angle, column, row) - linesAt(look, 0, column, row);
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

// A different shape that the current one can turn into well, or just a different one if there's none. Or this shape.
// It starts to appear at start.
function nextLook(from: Look | null, now: number, start: number, shape?: string): Look {
	const looks = Array.from({ length: 40 }, () =>
		pick(randomLooks(start).filter((look) => (shape ? look.shape === shape : look.shape !== from?.shape))),
	);
	return looks.find((look) => !isTooSame(from ?? look, look, start, spacingAt(now))) ?? looks[0];
}

// Shows this look for a while, and then turns it into a different one.
function changeFrom(from: Look, now: number) {
	const start = now + hold;
	return { from, to: nextLook(from, now, start), start };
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

	// Through all shapes in order, in both directions. By itself, the next one is random.
	step(current, now, direction) {
		const { shape } = now < current.start + change / 2 ? current.from : current.to;
		const shapes = randomLooks(now).map((look) => look.shape);
		const next = shapes[(shapes.indexOf(shape) + direction + shapes.length) % shapes.length];
		return { ...current, ...changeFrom(nextLook(null, now, now, next), now) };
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
		for (const { column, row, x, y } of moonsIn(view, spacing, driftAt(scene.skew, now), size)) {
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
