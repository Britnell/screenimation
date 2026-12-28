// A grid of moons that fills the screen, all waxing and waning forever at about the same speed. Only how far along
// each one is differs. Neighbours are always close to each other, so together they show one large, clear shape: bands,
// arrows, rings, diamonds or a spiral, which travels as the moons change.
// The shape slowly turns into another one, so slowly that no moon visibly speeds up.
// All moons turn around the same axis, which very slowly turns. As in arms, it slowly tilts across and down: moons
// towards the edges are slightly ahead or behind the middle one. The grid itself slowly skews in the same way.
// A few moons light up in the accent colour. They change colour when they're new, so nobody can see it happen.
// Every screen shows its own grid around its own middle.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, moonSize, type Pattern } from "../canvas";
import { continueDrift, driftAt, ease, firstDrift, gridOf, type Drift, type DriftOptions } from "../drift";
import { createSurface } from "../surface";

// The shape: how far ahead each moon is of the one before it, in full cycles, so 0.1 repeats every 10 moons.
type Look = {
	across: number;
	down: number;
	sides: number; // from the vertical centre line to either side. Together with down it makes arrows
	round: number; // from the middle outwards, in circles
	diamond: number; // the same, but in diamonds
	spacing: number; // between moons, in CSS pixels
};
type Moons = {
	pattern: "moons";
	from: Look;
	to: Look;
	start: number; // of the change, in server time (ms)
	duration: number; // ms
	spiral: number; // 1 or -1 for a spiral that way round, or 0. The same for the whole run, or it would show a cut
	turning: number; // which way the axis turns: 1 or -1
	tilt: Drift; // how far the axis is ahead at the right and bottom edges, in degrees. As far behind at the others
	skew: Drift; // of the grid
};

const cycle = 11_000; // from new moon to new moon (ms)
const size = 0.46; // radius, as a fraction of the spacing. Half would touch
const spacingRange = { min: 72, max: 110 }; // CSS pixels, at the largest size. Smaller sizes only zoom out
const minChange = 40_000; // how long one look takes to turn into the next (ms). Usually longer, see durationOf
const maxSpeedUp = 0.25; // how much faster or slower a moon goes at most meanwhile, as a fraction
const maxShift = 2.5; // how many cycles any moon can gain or lose in one change. With more it would take minutes
const pause = { min: 10_000, max: 20_000 }; // between changes (ms). Also gives every screen time to receive the next
// Cycles per moon. With less, a whole phone is light or dark at once. With more, neighbours differ so much that it
// looks like noise.
const gradient = { min: 0.07, max: 0.12 };
const maxSameness = 0.55; // how much all moons of a screen can be alike, from 0 (every phase as common) to 1 (all the same)
const spiralChance = 0.35; // of every run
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

// One shape at a time, as several on top of each other look like noise. A spiral is a shape of its own already, and
// only goes with rings.
function randomLook(spiral: number): Look {
	const none = { across: 0, down: 0, sides: 0, round: 0, diamond: 0 };
	const amount = random(gradient.min, gradient.max) * either();
	const slope = random(Math.PI / 6, Math.PI / 3); // of diagonal bands and arrows
	const [level, steep] = [Math.cos(slope) * amount * either(), Math.sin(slope) * amount];
	const shapes = [
		{ down: amount },
		{ across: level, down: steep },
		{ sides: level, down: steep },
		{ round: amount },
		{ diamond: amount },
	];
	return {
		...none,
		...(spiral ? { round: amount } : pick(shapes)),
		spacing: random(spacingRange.min, spacingRange.max),
	};
}

// How far ahead a moon is, in cycles. This is the whole shape. It only depends on the place in the grid, so it stays
// the same while the grid skews.
const aheadAt = ({ across, down, sides, round, diamond }: Look, column: number, row: number) =>
	across * column +
	down * row +
	sides * Math.abs(column) +
	round * Math.hypot(column, row) +
	diamond * (Math.abs(column) + Math.abs(row));

// Going all the way round is exactly one cycle, so there's no cut. The middle isn't exactly on a moon, as that would
// have no angle.
const spiralAt = (column: number, row: number) => Math.atan2(row - 0.01, column - 0.01) / (2 * Math.PI);

// The moons on a screen, without any skew.
function moonsOn({ width, height }: { width: number; height: number }, { spacing }: Look) {
	const scaled = (spacing * moonSize) / spacingRange.max;
	return gridOf(width / 2 / scaled, height / 2 / scaled, { x: 0, y: 0 });
}

// How many cycles the furthest moon gains or loses between two looks.
const shiftBetween = (from: Look, to: Look) =>
	Math.max(
		...layout.screens.flatMap((screen) =>
			moonsOn(screen, to).map(({ column, row }) =>
				Math.abs(aheadAt(to, column, row) - aheadAt(from, column, row)),
			),
		),
	);

// Long enough for the furthest moon to never visibly speed up. Halfway it goes pi / 2 times as fast as on average.
const durationOf = (from: Look, to: Look) =>
	Math.max((shiftBetween(from, to) * (Math.PI / 2) * cycle) / maxSpeedUp, minChange);

// Whether some screen would be mostly light or dark at once, at any moment between two looks.
function isTooSame(from: Look, to: Look, spiral: number) {
	return layout.screens.some((screen) => {
		const places = moonsOn(screen, to);
		return [0.25, 0.5, 0.75, 1].some((progress) => {
			let [x, y] = [0, 0];
			for (const { column, row } of places) {
				const ahead = mix(aheadAt(from, column, row), aheadAt(to, column, row), progress);
				const angle = (ahead + spiral * spiralAt(column, row)) * 2 * Math.PI;
				x += Math.cos(angle);
				y += Math.sin(angle);
			}
			return Math.hypot(x, y) / places.length > maxSameness;
		});
	});
}

// A random look that the current one can turn into well. If there's none, it only changes the spacing.
function nextLook(from: Look, spiral: number): Look {
	for (let i = 0; i < 40; i++) {
		const to = randomLook(spiral);
		if (shiftBetween(from, to) <= maxShift && !isTooSame(from, to, spiral)) return to;
	}
	return { ...from, spacing: random(spacingRange.min, spacingRange.max) };
}

function firstLook(spiral: number) {
	const looks = Array.from({ length: 20 }, () => randomLook(spiral));
	return looks.find((look) => !isTooSame(look, look, spiral)) ?? looks[0];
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

export const moons: Pattern<Moons> = {
	name: "moons",
	items: surface.items,

	next(current, now) {
		const nextChange = (from: Look, spiral: number) => {
			const to = nextLook(from, spiral);
			return { from, to, start: now + random(pause.min, pause.max), duration: durationOf(from, to) };
		};
		if (!current) {
			const spiral = Math.random() < spiralChance ? either() : 0;
			return {
				pattern: "moons",
				...nextChange(firstLook(spiral), spiral),
				spiral,
				turning: either(),
				tilt: firstDrift(now, tilting),
				skew: firstDrift(now, skewing),
			};
		}
		const tilt = continueDrift(current.tilt, now, tilting);
		const skew = continueDrift(current.skew, now, skewing);
		if (tilt !== current.tilt || skew !== current.skew) return { ...current, tilt, skew };
		if (now < current.start + current.duration) return null;
		return { ...current, ...nextChange(current.to, current.spiral) };
	},

	draw(scene, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const { from, to, spiral } = scene;
		const progress = ease((now - scene.start) / scene.duration);
		const fullSpacing = mix(from.spacing, to.spacing, progress);
		const spacing = (fullSpacing * moonSize) / spacingRange.max;
		const radius = size * spacing;
		const halfWidth = view.width / 2 / spacing; // in moons
		const halfHeight = view.height / 2 / spacing;
		// Within one turn, as canvas functions aren't precise enough for the huge angles that the clock would give.
		const axis = (scene.turning * (now % axisTurn) * 360) / axisTurn;
		const tilt = driftAt(scene.tilt, now);

		const discs = new Path2D();
		const lit: number[][] = [];
		const litAccent: number[][] = [];
		for (const { column, row, x, y } of gridOf(halfWidth + size, halfHeight + size, driftAt(scene.skew, now))) {
			const ahead = mix(aheadAt(from, column, row), aheadAt(to, column, row), progress);
			const cycles = now / cycle + ahead + spiral * spiralAt(column, row);
			const whole = Math.floor(cycles);
			const angle = axis + (tilt.x * x) / halfWidth + (tilt.y * y) / halfHeight;
			const middleX = view.x + view.width / 2 + x * spacing;
			const middleY = view.y + view.height / 2 + y * spacing;
			discs.moveTo(middleX + radius, middleY);
			discs.arc(middleX, middleY, radius, 0, 2 * Math.PI);
			const isAccent = hash(column, row, whole) < accentChance;
			(isAccent ? litAccent : lit).push([middleX, middleY, cycles - whole, (angle * Math.PI) / 180]);
		}
		context.fillStyle = colors.darker;
		context.fill(discs);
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
