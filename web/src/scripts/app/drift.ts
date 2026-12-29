// Values that slowly drift between 0 and random sizes, across (x) and down (y) independently. And a grid that such a
// drift can skew. Used by arms and moons, and sunflower for its easing.
import { random } from "../color";

// One gradual change from one value to another, such as a joint of an arm turning.
export type Move = {
	from: number;
	to: number;
	start: number; // in server time (ms). Until then it pauses
	duration: number; // ms
};
// Where the middle of the grid is, from the middle of the screen, in spacings.
export type Offset = { x: number; y: number };
// How far each row is shifted sideways from the one above it (x), and each column down from the one to its left (y),
// in spacings. 0 is a straight grid.
export type Skew = { x: number; y: number };
// The current or next change of x and y, independent of each other.
export type Drift = { x: Move; y: Move };

// How a value drifts, for x and y separately.
export type DriftOptions = {
	size: { min: number; max: number }; // to either side
	smallBias: number; // 1 makes every size as likely, 2 (squared) or more makes small ones more likely
	levelChance: number; // how often it goes to 0, or stays there, instead of to a random size
	pause: { min: number; max: number }; // between changes (ms). Also gives every screen time to receive the next one
} & (
	| { speed: number } // change per ms, on average. Larger changes take longer
	| { duration: { min: number; max: number } } // of every change (ms), whatever its size
);

export const endOf = ({ start, duration }: Move) => start + duration;

export const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
export const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

export const valueAt = ({ from, to, start, duration }: Move, time: number) =>
	from + (to - from) * ease((time - start) / duration);

// From any value to any other, or to 0. For x or y of the tilt or skew.
export function nextDrift(from: number, now: number, options: DriftOptions): Move {
	const { size, smallBias, levelChance, pause } = options;
	const randomSide = Math.random() < 0.5 ? -1 : 1;
	const side = Math.sign(from) || randomSide; // only changes sides after stopping at 0, to avoid big swings
	const target = side * (size.min + (size.max - size.min) * Math.random() ** smallBias);
	const to = Math.random() < levelChance ? 0 : target;
	const change = Math.abs(to - from);
	const time = "speed" in options ? change / options.speed : random(options.duration.min, options.duration.max);
	const duration = change ? Math.max(time, 1) : 1; // not 0 when staying level, as it's divided by
	return { from, to, start: now + random(pause.min, pause.max), duration };
}

export const firstDrift = (now: number, options: DriftOptions): Drift => ({
	x: nextDrift(0, now, options),
	y: nextDrift(0, now, options),
});

// Adds the next change of x or y once the last one is done. Otherwise it returns the same object.
export function continueDrift(drift: Drift, now: number, options: DriftOptions): Drift {
	const { x, y } = drift;
	if (now >= endOf(x)) return { x: nextDrift(x.to, now, options), y };
	if (now >= endOf(y)) return { x, y: nextDrift(y.to, now, options) };
	return drift;
}

export const driftAt = ({ x, y }: Drift, now: number) => ({ x: valueAt(x, now), y: valueAt(y, now) });

// Where a place in the grid is, in spacings from the middle of the screen. Column 0, row 0 stays where it is whatever
// the skew.
export const placeOf = (column: number, row: number, offset: Offset, skew: Skew): Offset => ({
	x: offset.x + column + row * skew.x,
	y: offset.y + row + column * skew.y,
});

// Every place up to this far from the middle of the screen, in spacings. The grid has no end, so it still fills the
// screen however far it's skewed.
export function gridOf(furthestX: number, furthestY: number, skew: Skew, offset: Offset = { x: 0, y: 0 }) {
	// Skewed columns bring in rows from further up or down.
	const extra = Math.abs(skew.y) * (furthestX + Math.abs(offset.x));
	const lastRow = Math.ceil((furthestY + Math.abs(offset.y) + extra) / (1 - Math.abs(skew.x * skew.y)));
	const places: { column: number; row: number; x: number; y: number }[] = [];
	for (let row = -lastRow; row <= lastRow; row++) {
		const start = offset.x + row * skew.x; // of column 0
		for (let column = Math.ceil(-furthestX - start); column <= furthestX - start; column++) {
			const place = placeOf(column, row, offset, skew);
			if (Math.abs(place.y) <= furthestY) places.push({ column, row, ...place });
		}
	}
	return places;
}
