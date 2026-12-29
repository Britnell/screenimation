// The head of a sunflower that never stops growing. New petals appear in the middle, each turned by the same angle
// from the one before it, and push the older ones outwards. Everything follows from that one angle: near the
// golden angle the petals pack into spiral arms, and at a simple fraction of a turn the arms straighten into spokes.
// The angle drifts extremely slowly around such values, so arms form, straighten and wind the other way.
// The shape of new petals slowly changes too, from thin to wide and from a plain petal to a bodhi leaf. A petal keeps
// the shape it started with, so every change travels outwards.
// Every screen shows the same flower around its own middle, scaled to reach its corners.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, type Pattern } from "../canvas";
import { clamp, ease, endOf, valueAt, type Move } from "../drift";
import { createSurface } from "../surface";

type Sunflower = {
	pattern: "sunflower";
	family: number; // index in families
	divergence: Move; // the angle from each petal to the next, in turns
	turned: number; // how far the flower had turned at the start of that move, in turns
	arms: number; // how many arms the colours follow
	coloring: "stripes" | "waves" | "rings";
	accent: boolean; // whether one arm has the accent colour
};

const interval = 380; // between new petals (ms)
const petalCount = 215; // from the middle to the corners of the screen
const extraPetals = 75; // beyond that, as petals are large and reach back in
const growth = 0.75; // 0.5 spaces petals evenly. More gives the outer ones more space
// A new petal quickly gets its first size, and then grows evenly on its way to the corners. In screen radiuses.
const size = { first: 0.055, corner: 0.19, firstDuration: 1900 };
// Outer petals move by far the most when the angle changes, as they are hundreds of petals away from the middle.
const outerSpeed = 0.085; // the average of those at the corners, in screen radiuses per second
const pause = { min: 1000, max: 5000 }; // between changes of the angle (ms). Also gives screens time to receive the next

// The shape of a new petal. Each value swings between its min and max. Two periods (ms) together make it irregular,
// with a few minutes from one end to the other. A petal takes 80 seconds to reach the corners, so much shorter periods
// would show several shapes at once.
const shape = {
	width: { min: 0.3, max: 0.8, periods: [410_000, 270_000] }, // as a fraction of the length. 1 would be round
	point: { min: 0, max: 1, periods: [530_000, 330_000] }, // from a plain petal to a bodhi leaf with a drawn-out tip
};

// Ranges of the angle where the petals stay well spread, in turns, and how many arms they show there.
// Outside of these there are only a few arms, with large gaps.
const families = [
	{ min: 0.3752, max: 0.3843, arms: [8, 13, 21] }, // around the golden angle, 137.5 degrees
	{ min: 0.2729, max: 0.2782, arms: [7, 11, 18] },
	{ min: 0.4168, max: 0.4213, arms: [7, 12, 19] },
];

const surface = createSurface();

// The sum of the value over time since the start of the move.
function sumSince({ from, to, start, duration }: Move, time: number) {
	const progress = clamp((time - start) / duration);
	const eased = (progress - Math.sin(progress * Math.PI) / Math.PI) / 2; // the sum of ease
	const after = Math.max(time - start - duration, 0);
	return from * (time - start) + (to - from) * (eased * duration + after);
}

// Turns the whole flower back as much as growing turns it, so petals only move sideways when the angle changes.
const turnedAt = ({ turned, divergence }: Sunflower, time: number) => turned + sumSince(divergence, time) / interval;

const pick = <T>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];

// To anywhere in the range, but always far enough to change the picture.
function nextAngle(from: number, family: number, now: number): Move {
	const { min, max } = families[family];
	let to: number;
	do to = random(min, max);
	while (Math.abs(to - from) < (max - min) / 4);
	const speed = outerSpeed / 1000 / (2 * Math.PI * petalCount); // turns per ms
	return { from, to, start: now + random(pause.min, pause.max), duration: Math.abs(to - from) / speed };
}

function newFlower(now: number): Sunflower {
	const family = Math.floor(Math.random() * families.length);
	const { min, max, arms } = families[family];
	return {
		pattern: "sunflower",
		family,
		divergence: nextAngle(random(min, max), family, now),
		turned: Math.random(),
		arms: pick(arms),
		coloring: pick(["stripes", "waves", "rings"] as const),
		accent: Math.random() < 0.6,
	};
}

// The same on every screen, as it only depends on when the petal appeared.
function swing({ min, max, periods }: { min: number; max: number; periods: number[] }, time: number) {
	const [slow, fast] = periods.map((period) => Math.sin((time / period) * 2 * Math.PI));
	return min + (max - min) * clamp(0.5 + 0.4 * slow + 0.25 * fast);
}

type Tone = "light" | "middle" | "dark" | "accent";
function toneOf(seed: number, { family, arms, coloring, accent }: Sunflower): Tone {
	// Every so many petals, the next one is almost at the same angle, and together they're an arm. This numbers the
	// arms clockwise. The whole range gives the same number
	// of steps, so the colours never change while the angle does.
	const steps = Math.round(families[family].min * arms);
	const arm = ((seed % arms) * steps) % arms;
	if (accent && arm === 0) return "accent";
	if (coloring === "rings") return (["light", "middle", "dark", "middle"] as const)[Math.floor(seed / 21) % 4];
	if (coloring === "waves") {
		const height = Math.cos((arm / arms) * 2 * Math.PI * (arms > 12 ? 3 : 2));
		return height > 0.4 ? "light" : height < -0.4 ? "dark" : "middle";
	}
	return arm % 2 ? "light" : "dark";
}

// Fills a whole petal, or only the half on one side of its length. x and y are its middle, and along is a vector from
// there to its tip.
function fillPetal(
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	alongX: number,
	alongY: number,
	width: number,
	point: number,
	isWhole: boolean,
) {
	// The control points, from -1 (base) to 1 (tip) along the petal. A more pointed one is round and widest near its
	// base, and curves inwards before the tip.
	const low = { along: -0.33 - 0.47 * point, side: width * (1.33 + 0.92 * point) };
	const high = { along: 0.33 + 0.07 * point, side: width * 1.33 * (1 - point) };
	const pointX = (along: number, side: number) => x + alongX * along - alongY * side;
	const pointY = (along: number, side: number) => y + alongY * along + alongX * side;
	const curve = (from: typeof low, to: typeof low, side: number, end: number) =>
		context.bezierCurveTo(
			pointX(from.along, from.side * side),
			pointY(from.along, from.side * side),
			pointX(to.along, to.side * side),
			pointY(to.along, to.side * side),
			pointX(end, 0),
			pointY(end, 0),
		);
	context.beginPath();
	context.moveTo(pointX(-1, 0), pointY(-1, 0));
	curve(low, high, 1, 1);
	if (isWhole) curve(high, low, -1, -1);
	context.fill();
}

export const sunflower: Pattern<Sunflower> = {
	name: "sunflower",
	items: surface.items,

	next(current, now) {
		if (!current) return newFlower(now);
		if (now < endOf(current.divergence)) return null;
		// Once the angle has stopped changing, it goes somewhere else.
		const divergence = nextAngle(current.divergence.to, current.family, now);
		return { ...current, divergence, turned: turnedAt(current, divergence.start) % 1 };
	},

	draw(flower, now, view) {
		const colors = palette(hue);
		// Each petal has one colour. Half of it gets a thin layer of another, as if light falls on it from one side.
		const tones: Record<Tone, { color: string; shade: string; opacity: number }> = {
			light: { color: colors.lightest, shade: colors.lighter, opacity: 0.4 }, // more colourful, hardly darker
			middle: { color: colors.lighter, shade: colors.darkest, opacity: 0.18 },
			dark: { color: colors.darker, shade: colors.darkest, opacity: 0.3 },
			accent: { color: colors.accent, shade: colors.accentDarker, opacity: 0.6 },
		};
		background.fillColor = new paper.Color(colors.darkest);
		const context = surface.begin(view);
		const middleX = view.x + view.width / 2;
		const middleY = view.y + view.height / 2;
		const reach = Math.hypot(view.width, view.height) / 2;
		const newest = Math.floor(now / interval);
		const step = valueAt(flower.divergence, now);
		const turned = turnedAt(flower, now);

		// From old to new, so the newest are on top.
		for (let seed = newest - petalCount - extraPetals; seed <= newest; seed++) {
			const born = seed * interval;
			const age = now / interval - seed; // in petals
			const angle = (age * step - turned) * 2 * Math.PI;
			const distance = (age / petalCount) ** growth; // in screen radiuses, like the size
			const x = Math.cos(angle);
			const y = Math.sin(angle);
			const width = swing(shape.width, born);
			const grown = size.first + (size.corner - size.first) * distance;
			// Thin petals are slightly longer, up to about an eighth.
			const half = reach * grown * ease((now - born) / size.firstDuration) * 0.89 * width ** -0.12;
			const petalX = middleX + x * distance * reach;
			const petalY = middleY + y * distance * reach;
			if (
				Math.abs(petalX - middleX) > view.width / 2 + half ||
				Math.abs(petalY - middleY) > view.height / 2 + half
			)
				continue;
			const point = swing(shape.point, born);
			const { color, shade, opacity } = tones[toneOf(seed, flower)];
			context.fillStyle = color;
			fillPetal(context, petalX, petalY, x * half, y * half, width, point, true);
			context.globalAlpha = opacity;
			context.fillStyle = shade;
			fillPetal(context, petalX, petalY, x * half, y * half, width, point, false);
			context.globalAlpha = 1;
		}
	},
};
