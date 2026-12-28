// The head of a sunflower that never stops growing. New seeds appear in the middle, each turned by the same angle
// from the one before it, and push the older ones outwards. Everything follows from that one angle: near the
// golden angle the seeds pack into spiral arms, and at a simple fraction of a turn the arms straighten into spokes.
// The angle drifts extremely slowly around such values, so arms form, straighten and wind the other way.
// Now and then a new crop starts in the middle, with another angle, shape and colours, and grows over the old one.
// Every screen shows the same flower around its own middle, scaled to reach its corners.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, type Pattern } from "../canvas";
import { createSurface } from "../surface";

// One gradual change from one value to another.
type Move = {
	from: number;
	to: number;
	start: number; // in server time (ms). Until then it pauses
	duration: number; // ms
};
type Shape = keyof typeof shapes;
type Crop = {
	first: number; // its first seed. Seeds are numbered in the order they appear, forever
	family: number; // index in families
	divergence: Move; // the angle from each seed to the next, in turns
	turned: number; // how far the crop had turned at the start of that move, in turns
	shape: Shape;
	arms: number; // how many arms the colours follow
	coloring: "stripes" | "waves" | "rings";
	accent: boolean; // whether one arm has the accent colour
};
type Sunflower = {
	pattern: "sunflower";
	crops: Crop[]; // from old to new. The last one is still growing
	nextCrop: number; // in server time (ms)
};

const interval = 380; // between new seeds (ms)
const seedCount = 215; // from the middle to the corners of the screen
const extraSeeds = 45; // beyond that, as seeds are large and reach back in
const growth = 0.6; // 0.5 packs seeds evenly. More makes the outer ones larger
// Outer seeds move by far the most when the angle changes, as they are hundreds of seeds away from the middle.
const outerSpeed = 0.085; // the average of those at the corners, in screen radiuses per second
const pause = { min: 1000, max: 5000 }; // between changes of the angle (ms). Also gives screens time to receive the next
const cropInterval = { min: 110_000, max: 180_000 }; // ms
const notice = 700; // how long before it appears a crop is sent (ms)
const pulse = { size: 0.13, duration: 9000, waves: 1.5 }; // rings of slightly larger seeds that travel outwards

// Ranges of the angle where the seeds stay well spread, in turns, and how many arms they show there.
// Outside of these there are only a few arms, with large gaps.
const families = [
	{ min: 0.3752, max: 0.3843, arms: [8, 13, 21] }, // around the golden angle, 137.5 degrees
	{ min: 0.2729, max: 0.2782, arms: [7, 11, 18] },
	{ min: 0.4168, max: 0.4213, arms: [7, 12, 19] },
];

// Length and width as a fraction of the space a seed has. More than about 1 overlaps.
const shapes = {
	dot: { length: 1.2, width: 1.2 },
	petal: { length: 1.9, width: 1.05 },
	diamond: { length: 1.35, width: 0.95 },
};

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

const endOf = ({ start, duration }: Move) => start + duration;

const valueAt = ({ from, to, start, duration }: Move, time: number) =>
	from + (to - from) * ease((time - start) / duration);

// The sum of the value over time since the start of the move.
function sumSince({ from, to, start, duration }: Move, time: number) {
	const progress = clamp((time - start) / duration);
	const eased = (progress - Math.sin(progress * Math.PI) / Math.PI) / 2; // the sum of ease
	const after = Math.max(time - start - duration, 0);
	return from * (time - start) + (to - from) * (eased * duration + after);
}

// Turns the whole crop back as much as growing turns it, so seeds only move sideways when the angle changes.
const turnedAt = ({ turned, divergence }: Crop, time: number) => turned + sumSince(divergence, time) / interval;

const pick = <T>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];

// To anywhere in the range, but always far enough to change the picture.
function nextAngle(from: number, family: number, now: number): Move {
	const { min, max } = families[family];
	let to: number;
	do to = random(min, max);
	while (Math.abs(to - from) < (max - min) / 4);
	const speed = outerSpeed / 1000 / (2 * Math.PI * seedCount); // turns per ms
	return { from, to, start: now + random(pause.min, pause.max), duration: Math.abs(to - from) / speed };
}

function newCrop(first: number, now: number, previous?: Crop): Crop {
	const family = Math.floor(Math.random() * families.length);
	const { min, max, arms } = families[family];
	return {
		first,
		family,
		divergence: nextAngle(random(min, max), family, now),
		turned: Math.random(),
		shape: pick((Object.keys(shapes) as Shape[]).filter((shape) => shape !== previous?.shape)),
		arms: pick(arms),
		coloring: pick(["stripes", "waves", "rings"] as const),
		accent: Math.random() < 0.6,
	};
}

// Once the angle has stopped changing, it goes somewhere else.
function continueCrop(crop: Crop, now: number): Crop {
	if (now < endOf(crop.divergence)) return crop;
	const divergence = nextAngle(crop.divergence.to, crop.family, now);
	return { ...crop, divergence, turned: turnedAt(crop, divergence.start) % 1 };
}

type Tone = "light" | "middle" | "dark" | "accent";
function toneOf(seed: number, { family, arms, coloring, accent }: Crop): Tone {
	// Every so many seeds, the next one is almost at the same angle, and together they're an arm. This numbers the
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

// Fills a whole seed, or only the half on one side of its length. x and y are its middle, and along is a vector from
// there to its tip.
function fillSeed(
	context: CanvasRenderingContext2D,
	shape: Shape,
	x: number,
	y: number,
	alongX: number,
	alongY: number,
	isWhole: boolean,
) {
	context.beginPath();
	if (shape === "dot") {
		const angle = Math.atan2(alongY, alongX);
		context.arc(x, y, Math.hypot(alongX, alongY), angle, angle + (isWhole ? 2 : 1) * Math.PI);
		context.fill();
		return;
	}
	const { width, length } = shapes[shape];
	const wide = (width / length) * (shape === "petal" ? 2 : 1); // a curve only gets halfway to its control point
	const sideX = -alongY * wide;
	const sideY = alongX * wide;
	context.moveTo(x - alongX, y - alongY);
	if (shape === "petal") {
		context.quadraticCurveTo(x + sideX, y + sideY, x + alongX, y + alongY);
		if (isWhole) context.quadraticCurveTo(x - sideX, y - sideY, x - alongX, y - alongY);
	} else {
		context.lineTo(x + sideX, y + sideY);
		context.lineTo(x + alongX, y + alongY);
		if (isWhole) context.lineTo(x - sideX, y - sideY);
	}
	context.fill();
}

export const sunflower: Pattern<Sunflower> = {
	name: "sunflower",
	items: surface.items,

	next(current, now) {
		const nextCrop = () => now + random(cropInterval.min, cropInterval.max);
		const newest = Math.floor(now / interval);
		if (!current) {
			const crop = newCrop(newest - seedCount - extraSeeds, now);
			return { pattern: "sunflower", crops: [crop], nextCrop: nextCrop() };
		}
		if (now >= current.nextCrop) {
			const crop = newCrop(Math.ceil((now + notice) / interval), now, current.crops[current.crops.length - 1]);
			// Drops crops that have grown out of sight, which is when the one after them has reached the end.
			const visible = current.crops.filter((_, i) => {
				const after = current.crops[i + 1];
				return !after || newest - after.first <= seedCount + extraSeeds;
			});
			return { pattern: "sunflower", crops: [...visible, crop], nextCrop: nextCrop() };
		}
		const crops = current.crops.map((crop) => continueCrop(crop, now));
		return crops.some((crop, i) => crop !== current.crops[i]) ? { ...current, crops } : null;
	},

	draw({ crops }, now, view) {
		const colors = palette(hue);
		// The two sides of a seed, as if light falls on it from one side.
		const tones: Record<Tone, [string, string]> = {
			light: [colors.lightest, colors.lighter],
			middle: [colors.lighter, colors.darker],
			dark: [colors.darker, colors.darkest],
			accent: [colors.accent, colors.accentDarker],
		};
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const middleX = view.x + view.width / 2;
		const middleY = view.y + view.height / 2;
		const reach = Math.hypot(view.width, view.height) / 2;
		const scale = reach / seedCount ** growth;
		const newest = Math.floor(now / interval);
		const angles = crops.map((crop) => ({ step: valueAt(crop.divergence, now), turned: turnedAt(crop, now) }));

		// From old to new, so the newest are on top.
		let i = 0;
		for (let seed = newest - seedCount - extraSeeds; seed <= newest; seed++) {
			while (i + 1 < crops.length && seed >= crops[i + 1].first) i++;
			const crop = crops[i];
			const age = now / interval - seed; // in seeds
			const angle = (age * angles[i].step - angles[i].turned) * 2 * Math.PI;
			const distance = scale * age ** growth;
			const x = Math.cos(angle);
			const y = Math.sin(angle);
			// The square root of the area that each seed has here.
			const space = scale * Math.sqrt(2 * Math.PI * growth) * age ** (growth - 0.5);
			const wave = Math.sin(2 * Math.PI * ((distance / reach) * pulse.waves - now / pulse.duration));
			const size = space * (1 + pulse.size * wave) * ease(age / 5);
			const seedX = middleX + x * distance;
			const seedY = middleY + y * distance;
			if (Math.abs(seedX - middleX) > view.width / 2 + size || Math.abs(seedY - middleY) > view.height / 2 + size)
				continue;
			const [bright, shaded] = tones[toneOf(seed, crop)];
			const half = (shapes[crop.shape].length / 2) * size;
			context.fillStyle = bright;
			fillSeed(context, crop.shape, seedX, seedY, x * half, y * half, true);
			context.fillStyle = shaded;
			fillSeed(context, crop.shape, seedX, seedY, x * half, y * half, false);
		}
	},
};
