// A grid of moons that fills the screen, all waxing and waning forever at the same speed. Only how far along each
// one is differs, and which way its lit side faces. Both follow smooth fields across the grid, so large shapes
// appear in it: bands, rings, diamonds, arrows and spirals, which travel as the moons change.
// The fields slowly turn into other ones. A spiral can't fade in, as its arms would have a cut in them, so its middle
// drifts in from far outside the screen instead, and leaves in the same way.
// The grid slowly changes too, between straight and honeycomb, and between larger and smaller.
// A few moons light up in the accent colour. They change colour when they're new, so nobody can see it happen.
// Every screen shows its own grid around its own middle.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
// Everything that slowly changes. Distances are in moons, and what's per moon is in full cycles (or full turns for
// the tilt), so 0.1 repeats every 10 moons.
type Look = {
	phase: {
		across: number;
		down: number;
		sides: number; // from the vertical centre line to either side. Together with down it makes arrows
		round: number; // from the middle outwards, in circles
		diamond: number; // the same, but in diamonds
	};
	checker: number; // how far every other moon is ahead, in cycles
	swirls: Point[]; // the middle of each spiral, from the middle of the screen
	tilt: Point; // how much the lit side turns per moon
	fan: Point; // the moons' lit sides all turn round this point
	honeycomb: number; // from 0 (straight grid) to 1
	spacing: number; // between moons, in CSS pixels
};
type Moons = {
	pattern: "moons";
	from: Look;
	to: Look;
	start: number; // of the change, in server time (ms)
	duration: number; // ms
	directions: number[]; // which way each spiral turns: 1 or -1. The same for the whole run, or it would jump
};

const cycle = 11_000; // from new moon to new moon (ms)
const size = 0.46; // radius, as a fraction of the spacing. Half would touch
const spacing = { min: 72, max: 110 }; // CSS pixels
const change = { min: 22_000, max: 34_000 }; // how long one look takes to turn into the next (ms)
const pause = { min: 6000, max: 14_000 }; // between changes (ms). Also gives every screen time to receive the next
const gradient = { min: 0.1, max: 0.2 }; // cycles per moon
const swirlCount = 2;
const swirlChance = 0.5; // that a look has any spirals
const faraway = 30; // where spirals wait, in moons from the middle. So far that they hardly curve
const accentChance = 0.05; // for each moon, every cycle

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const mixPoints = (from: Point, to: Point, progress: number): Point => ({
	x: mix(from.x, to.x, progress),
	y: mix(from.y, to.y, progress),
});

const either = () => (Math.random() < 0.5 ? -1 : 1);
const pick = <T>(options: T[]) => options[Math.floor(Math.random() * options.length)];

function somewhereFar(): Point {
	const angle = random(0, 2 * Math.PI);
	return { x: Math.cos(angle) * faraway, y: Math.sin(angle) * faraway };
}

function randomPhase(): Look["phase"] {
	const none = { across: 0, down: 0, sides: 0, round: 0, diamond: 0 };
	const amount = () => random(gradient.min, gradient.max) * either();
	return pick([
		() => ({ ...none, across: amount(), down: amount() * 0.3 }),
		() => ({ ...none, down: amount() }),
		() => ({ ...none, across: amount(), down: amount() }),
		() => ({ ...none, sides: amount(), down: amount() }),
		() => ({ ...none, round: amount() }),
		() => ({ ...none, round: amount() }),
		() => ({ ...none, diamond: amount() }),
	])();
}

// Together in the middle for one spiral with two arms, or apart for two small ones.
function randomSwirls(): Point[] {
	if (Math.random() > swirlChance) return Array.from({ length: swirlCount }, somewhereFar);
	const middle = { x: 0.01, y: 0.01 }; // not exactly on a moon, as that wouldn't know which way to look
	return pick([
		() => [middle, middle],
		() => [middle, somewhereFar()],
		() => [
			{ x: 0.5, y: -2.5 },
			{ x: -0.5, y: 2.5 },
		],
	])();
}

const randomLook = (): Look => ({
	phase: randomPhase(),
	checker: Math.random() < 0.2 ? 0.5 : 0,
	swirls: randomSwirls(),
	tilt: Math.random() < 0.5 ? { x: 0, y: 0 } : { x: random(-0.06, 0.06), y: random(-0.06, 0.06) },
	fan: Math.random() < 0.4 ? { x: 0.01, y: 0.01 } : somewhereFar(),
	honeycomb: Math.random() < 0.5 ? 1 : 0,
	spacing: random(spacing.min, spacing.max),
});

function lookAt({ from, to, start, duration }: Moons, now: number): Look {
	const progress = ease((now - start) / duration);
	const phase = {} as Look["phase"];
	for (const key of Object.keys(from.phase) as (keyof Look["phase"])[])
		phase[key] = mix(from.phase[key], to.phase[key], progress);
	return {
		phase,
		checker: mix(from.checker, to.checker, progress),
		swirls: from.swirls.map((swirl, i) => mixPoints(swirl, to.swirls[i], progress)),
		tilt: mixPoints(from.tilt, to.tilt, progress),
		fan: mixPoints(from.fan, to.fan, progress),
		honeycomb: mix(from.honeycomb, to.honeycomb, progress),
		spacing: mix(from.spacing, to.spacing, progress),
	};
}

// Full turns from one point to another, so going all the way round is exactly 1 and leaves no cut.
const turnsAround = (x: number, y: number, middle: Point) => Math.atan2(y - middle.y, x - middle.x) / (2 * Math.PI);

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
		if (current && now < current.start + current.duration) return null;
		return {
			pattern: "moons",
			from: current ? current.to : randomLook(),
			to: randomLook(),
			start: now + random(pause.min, pause.max),
			duration: random(change.min, change.max),
			directions: current ? current.directions : Array.from({ length: swirlCount }, either),
		};
	},

	draw(scene, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const { phase, checker, swirls, tilt, fan, honeycomb, spacing } = lookAt(scene, now);
		const radius = size * spacing;
		const middleX = view.x + view.width / 2;
		const middleY = view.y + view.height / 2;
		const rowHeight = mix(1, Math.sqrt(3) / 2, honeycomb);
		const lastRow = Math.ceil((view.height / 2 + radius) / spacing / rowHeight);
		const lastColumn = Math.ceil((view.width / 2 + radius) / spacing + 0.25);

		const discs = new Path2D();
		const lit: number[][] = [];
		const litAccent: number[][] = [];
		for (let row = -lastRow; row <= lastRow; row++) {
			const isOdd = Math.abs(row % 2) === 1;
			for (let column = -lastColumn; column <= lastColumn; column++) {
				const x = column + (isOdd ? 0.25 : -0.25) * honeycomb;
				const y = row * rowHeight;
				let cycles =
					now / cycle +
					phase.across * x +
					phase.down * y +
					phase.sides * Math.abs(x) +
					phase.round * Math.hypot(x, y) +
					phase.diamond * (Math.abs(x) + Math.abs(y)) +
					(Math.abs((row + column) % 2) === 1 ? checker : 0);
				swirls.forEach((swirl, i) => (cycles += scene.directions[i] * turnsAround(x, y, swirl)));
				const turns = tilt.x * x + tilt.y * y + turnsAround(x, y, fan);
				const whole = Math.floor(cycles);
				const moon = [middleX + x * spacing, middleY + y * spacing, cycles - whole, turns * 2 * Math.PI];
				discs.moveTo(moon[0] + radius, moon[1]);
				discs.arc(moon[0], moon[1], radius, 0, 2 * Math.PI);
				(hash(column, row, whole) < accentChance ? litAccent : lit).push(moon);
			}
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
