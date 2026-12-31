// A new colour falls over the previous one, like a curtain with a wavy edge.
import paper from "paper";
import { baseColor, colorVariation, random, toCss, type Color } from "../../color";
import { background, hue, layout, type Pattern } from "../canvas";

// Sizes are fractions of all screens together: wavelength of the width, amplitude of the height.
type Wave = { amplitude: number; wavelength: number; phase: number };
// One colour falling over the previous one. Every screen works out the current edge from this.
type Curtain = {
	pattern: "curtain";
	hue: number; // the chosen hue that the new colour is a variation of
	from: Color;
	to: Color;
	waves: Wave[]; // added together to shape the bottom edge
	start: number; // when it starts falling, in server time (ms)
	fall: number; // time to cover all screens (ms)
	hold: number; // time to stay on the new colour (ms)
};

const curtainPath = new paper.Path({ closed: true });

// A wavelength well above 1 looks like a diagonal, around 1 like a full wave.
const randomWave = (maxAmplitude: number): Wave => ({
	amplitude: random(maxAmplitude / 3, maxAmplitude),
	wavelength: random(0.7, 3),
	phase: random(0, Math.PI * 2),
});

const nextCurtain = (from: Color, now: number): Curtain => ({
	pattern: "curtain",
	hue,
	from,
	to: colorVariation(hue, from),
	waves: [randomWave(0.2), randomWave(0.08)],
	// Slightly in the future, so every screen has it before it starts.
	start: now + 500,
	// Longer when screens are below each other, so it falls at the same speed.
	fall: (random(3500, 4500) * layout.bounds.height) / paper.view.size.height,
	hold: random(1000, 2000),
});

export const curtain: Pattern<Curtain> = {
	name: "curtain",
	items: curtainPath,

	// Choose the next curtain once the current one is done.
	// A newly chosen hue skips the hold, so it shows up quickly.
	next(current, now) {
		if (current) {
			const hold = current.hue === hue ? current.hold : 0;
			if (now < current.start + current.fall + hold) return null;
		}
		return nextCurtain(current?.to ?? baseColor(hue), now);
	},

	draw({ from, to, waves, start, fall }, now, view) {
		const { bounds } = layout;
		const { x: left, width } = view;
		background.fillColor = new paper.Color(toCss(from));
		// Starts with the whole edge above the highest screen, ends with all of it below the lowest.
		const progress = Math.min(Math.max((now - start) / fall, 0), 1);
		const reach = waves.reduce((sum, wave) => sum + wave.amplitude, 0);
		const middle = progress * (1 + 2 * reach) - reach;
		const steps = 48;
		const edge = Array.from({ length: steps + 1 }, (_, i) => {
			const x = left + (i / steps) * width;
			const y = waves.reduce(
				(sum, { amplitude, wavelength, phase }) =>
					sum + amplitude * Math.sin((x / bounds.width / wavelength) * Math.PI * 2 + phase),
				middle,
			);
			return [x, y * bounds.height];
		});
		// The top sits above all screens, so the shape never crosses itself.
		const curtainTop = -bounds.height;
		curtainPath.segments = [[left, curtainTop], ...edge, [left + width, curtainTop]] as any;
		curtainPath.fillColor = new paper.Color(toCss(to));
	},
};
