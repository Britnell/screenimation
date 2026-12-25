// A slow camera flight through gates. Each gate starts as a dot far away and grows until it covers
// the screen. Through its opening you see the next colour, with the next gate as a dot in it.
// Every screen shows the same flight in its own middle, instead of a part of the big picture.
import paper from "paper";
import { baseColor, colorVariation, random, type Color } from "../../color";
import { background, hue, type Pattern } from "../canvas";

const shapes = ["square", "semicircle", "arch", "rectangle", "triangle"] as const;
type Gate = {
	shape: (typeof shapes)[number];
	// Fractions of the gate's size.
	width: number;
	height: number;
	lean: number; // how far the tip of a triangle is from its middle. Negative is to the left
	color: Color; // seen through the opening. The hue is relative to the chosen one, so it follows the slider
	start: number; // when it appears, in server time (ms)
};
type Gates = {
	pattern: "gates";
	gates: Gate[]; // from close to far. The first one already covers every screen
};

const ratio = 6; // how many times bigger a gate is than the next one, when that one appears
const interval = 4800; // time between gates (ms), so also the time to grow by the ratio
// How much gates speed up as they get closer. 1 is real perspective, which is very sudden at the end.
// Higher is more even.
const evenness = 4;
const dotSize = 18; // CSS pixels. The same on every screen, so smaller screens are covered earlier
const appear = 1000; // time to grow from nothing to a dot (ms)
const horizon = 0.75; // where gates appear, as a fraction of the screen height from the top
// How high the camera is above the ground, as a fraction of the gate's size. Low, so the bottom of a
// gate hardly moves while the rest towers up. At 0 nothing below the horizon would ever be covered.
const cameraHeight = 0.1;

// Time from appearing to reaching the camera (ms).
const travel = interval / (1 - ratio ** (-1 / evenness));

const gateGroup = new paper.Group();

function nextGate(previous: Gate | undefined, start: number): Gate {
	const options = shapes.filter((shape) => shape !== previous?.shape);
	const shape = options[Math.floor(Math.random() * options.length)];
	const gate: Gate = {
		shape,
		width: 1,
		height: 1,
		lean: 0,
		color: colorVariation(0, previous?.color), // around 0, because the current hue is added when drawing
		start,
	};
	if (shape === "semicircle") gate.height = 0.5;
	if (shape === "arch") gate.width = random(0.4, 0.6);
	if (shape === "rectangle") {
		// Either tall or wide.
		if (Math.random() < 0.5) gate.width = random(0.4, 0.65);
		else gate.height = random(0.4, 0.65);
	}
	if (shape === "triangle") {
		gate.height = random(0.6, 1);
		gate.lean = random(-0.35, 0.35);
	}
	return gate;
}

function sizeAt({ start }: Gate, now: number) {
	const age = Math.max(now - start, 0);
	const grown = Math.min(age / appear, 1);
	// From 1 (far) to 0 (at the camera). Stops just before 0, where the size would be infinite.
	const distance = Math.max(1 - age / travel, 0.1);
	return (dotSize / distance ** evenness) * grown * grown * (3 - 2 * grown);
}

// The opening, standing on the ground with its middle at x.
function openingOf({ shape, width, height, lean }: Gate, size: number, x: number, ground: number) {
	const left = x - (width * size) / 2;
	const right = x + (width * size) / 2;
	const top = ground - height * size;
	if (shape === "triangle") {
		return new paper.Path({ segments: [[left, ground], [x + lean * size, top], [right, ground]], closed: true });
	}
	// A semicircle is an arch without the straight part.
	if (shape === "arch" || shape === "semicircle") {
		const shoulder = top + (right - left) / 2;
		const path = new paper.Path([new paper.Point(left, ground), new paper.Point(left, shoulder)]);
		path.arcTo(new paper.Point(x, top), new paper.Point(right, shoulder));
		path.lineTo(new paper.Point(right, ground));
		path.closePath();
		return path;
	}
	return new paper.Path.Rectangle(new paper.Point(left, top), new paper.Point(right, ground));
}

export const gates: Pattern<Gates> = {
	name: "gates",
	items: gateGroup,

	// Add the next gate just before it appears, so every screen has it in time.
	next(current, now) {
		if (!current) {
			// Starts as one colour.
			const first: Gate = { ...nextGate(undefined, now), color: baseColor(0) };
			return { pattern: "gates", gates: [first, nextGate(first, now + 1000)] };
		}
		const last = current.gates.at(-1)!;
		const start = last.start + interval;
		if (now < start - 500) return null;
		// By now the fourth last is far bigger than any screen, so only its colour matters.
		return { pattern: "gates", gates: [...current.gates.slice(-3), nextGate(last, Math.max(start, now))] };
	},

	draw({ gates: [covering, ...visible] }, now, view) {
		const colorOf = ({ color }: Gate) => new paper.Color({ ...color, hue: (hue + color.hue) % 360 });
		background.fillColor = colorOf(covering);
		gateGroup.removeChildren();
		for (const gate of visible) {
			const size = sizeAt(gate, now);
			if (!size) continue;
			const ground = view.y + view.height * horizon + cameraHeight * size;
			const opening = openingOf(gate, size, view.x + view.width / 2, ground);
			opening.fillColor = colorOf(gate);
			gateGroup.addChild(opening);
		}
	},
};
