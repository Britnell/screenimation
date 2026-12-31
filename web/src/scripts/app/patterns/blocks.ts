// A city of square columns seen from above, which fills the whole group of screens. They slowly rise and sink in waves,
// or form stairs, pyramids or a skyline, and turn from one into the other. Columns rest for a moment at whole heights,
// so their edges line up into larger shapes.
// Sometimes the ground tilts until every face has the same size. Then it's the old illusion of stacked cubes, where
// you can't tell which corners point towards you and which away.
// Here and there a small accent opens on the top of a column and closes again.
// Every group of screens shows the same city around its own middle, and each screen draws the part it covers.
import paper from "paper";
import { palette, random } from "../../color";
import { background, blockSize, hue, type Pattern } from "../canvas";
import { createSurface } from "../surface";

// All heights are in cubes: 1 is as high as a column is wide.
type Shape = keyof typeof shapes;
type Look = {
	shape: Shape;
	height: number; // from the lowest to the highest column
	length: number; // from one top to the next, in columns
	direction: number; // 1 travels outwards or down, -1 inwards or up
	seed: number; // for the skyline
	slope: number; // how much lower each next column towards the viewer is. Stairs have their own
	start: number; // when it's completely there, in server time (ms)
};
type Blocks = {
	pattern: "blocks";
	from: Look;
	to: Look;
	start: number; // of the change, in server time (ms)
	duration: number; // ms
};

const period = 16_000; // for a wave to travel its own length (ms)
const change = { normal: 14_000, stairs: 18_000 }; // how long one look takes to turn into the next (ms). Longer to and from stairs, which tilt the most
const pause = { min: 20_000, max: 30_000 }; // between changes (ms). Also gives every screen time to receive the next
const slope = { min: 0.25, max: 0.45 }; // enough to always see some of the front of every column
// Sorted by slope, every second shape on the way up and the others on the way down. So the ground tilts as little as
// possible from one to the next, also from the last to the first. Stairs are the steepest.
const order: Shape[] = ["pyramids", "valley", "diamonds", "cubes", "stairs", "ridges", "rings", "skyline"];
const cubeSize = 36; // of a cube's edge, in CSS pixels at the normal size setting. The same for every shape, so the view never zooms
const normalSize = 60; // that size setting. Others zoom in or out
const rest = 0.75; // how strongly columns hold on to whole heights, from 0 to below 1
const cubes = {
	step: 5000, // from one third of the columns starting to move to the next (ms)
	overlap: 0.33, // how much longer than a step each column moves, in steps. So the next ones start before it's done, and nothing ever stops
	// Extra time through the plain grid, in steps. Going through it takes two moves, and all other changes only one. At 0
	// both happen at once, so it takes as long as the others. Higher makes the grid flatter, but it seems to stay for longer.
	grid: 0,
	// Every change spreads in rings around a point away from the middle, or closes in on it. So on a screen it's a curved wave.
	late: 220, // how much later it is for every cube further away from that point (ms)
	away: { min: 5, max: 9 }, // how far the point is from the middle, in cubes. In a random direction
};
const pyramids = {
	steps: 4, // of each pyramid, when all are equally large
	slope: 1, // how high a step is, in cubes. Just low enough that they don't hide those behind them
	spacing: 8, // from the middle of one to the next, in columns. Leaves one column of ground in between
	// A sine wave runs through the rings of each pyramid. Low enough that a ring is always higher than the one around it.
	wave: 0.4, // how much higher and lower it makes them, in cubes
	period: { min: 8000, max: 13_000 }, // for a ring to go up and down once (ms)
	shift: 0.18, // how far each next ring is behind, in waves
	// Every other pyramid in every other row grows by a ring, and then by another, while all those around it lose as many.
	// So there's always one small one between two large ones. Then it gives them back. All times in ms.
	stolen: 2, // rings, at most
	move: 2700, // for one ring to come or go
	rest: 1000, // after every ring
	stay: 2800, // when all are equally large, and when the large ones are largest
};
const ridges = {
	side: 5, // from a valley up to the ridge, and the same down again, in columns
	height: 2.6, // of a ridge above the valleys, on average, in cubes
	wave: 1.2, // how much higher and lower the waves make it, in cubes
	length: 16, // of a wave, in rows
	period: 12_000, // for a wave to travel its own length (ms)
	slope: 0.6, // enough that the waves don't hide the rows behind them
};
const stairs = {
	drop: 0.4, // how much lower each next step is, on average, in cubes
	vary: 0.08, // how much more or less that is for each staircase. With the steepest wave, steps hardly ever go up
	between: 1.0, // how much lower the next staircase is, on average. Far more than a step, or it looks like a plain grid. In cubes
	uneven: 0.8, // how much closer together or further apart staircases can be than that, in cubes
	// Every staircase has its own sine wave, which runs down it, and up the ones next to it. All of these are different for each.
	length: { min: 5, max: 11 }, // of the wave, in steps. Short enough that a staircase never seems to move as a whole
	period: { min: 7000, max: 18_000 }, // for the wave to travel its own length (ms)
	steepness: { min: 0.22, max: 0.34 }, // how much it changes the drop of a step, in cubes. Less than the drop itself
};
const valley = {
	// How much lower each next column is than the one before, in cubes, which repeats in both directions. The zeros make
	// flat plateaus of 3 by 3 columns and steps of 3 by 1. Where the others cross, they look like a waffle.
	drops: [0, 0, 0.15, 0.43, 0.62, 0.62, 0.43, 0.15],
	slope: 0.3, // of the ground, which has to be the average of these
	move: 2400, // for all plateaus to move over by one column (ms)
	pause: 0, // before each move, while all plateaus are whole (ms)
	// Plateaus are like the fields of a checkerboard: the white ones are this much higher, and the black ones this much
	// lower. So one has a thick edge below it, and the next one above it. In cubes.
	raised: 0.65,
};
const skyline = {
	height: 8, // of the highest building, in cubes, with some room to spare
	floors: [1, 3, 2, 5, 1.5, 2.5], // cubes, for the buildings of a plot. Mostly low, so some stick out
	extra: 2, // the most cubes that a building gets on top of that
	// From a building rising to the next one rising in its place (ms). Different for each plot. Shorter means that more
	// buildings move at once: now it's nearly half of them. At least 3 times as long as the highest one takes to sink.
	cycle: { min: 25_500, max: 29_000 },
	move: { least: 4200, perFloor: 600 }, // how long a building takes to rise or sink, and how much longer for every cube of its height (ms)
};
const overlap = 0.7; // CSS pixels
const sparkle = { chance: 0.06, period: 14_000, size: 0.8 }; // accents: per column in every period (ms), part of the top

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

// Starts and stops gently. Goes from 0 to 1, like its input, and stays there outside of that.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;

// Always the same number from 0 to 1 for the same input. Every screen gets the same without sending it.
function hash(a: number, b: number, c: number) {
	let value = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
	value = Math.imul(value ^ (value >>> 13), 1103515245);
	return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

// Up and down in straight lines, from 0 to 1 and back for every 1 that goes in.
function zigzag(value: number) {
	const part = value - Math.floor(value);
	return part < 0.5 ? part * 2 : 2 - part * 2;
}
const swing = (value: number) => (1 - Math.cos(value * 2 * Math.PI)) / 2; // the same, but round

// How many rings the large pyramids have taken from their neighbours, this long after the start.
function stolenRings(elapsed: number) {
	const { stolen, move, rest, stay } = pyramids;
	const oneWay = stolen * move + (stolen - 1) * rest;
	const part = Math.max(elapsed, 0) % (2 * (stay + oneWay));
	const isBack = part >= stay + oneWay;
	const moving = part - stay - (isBack ? stay + oneWay : 0); // negative while nothing moves
	let rings = 0;
	for (let i = 0; i < stolen; i++) rings += ease((moving - i * (move + rest)) / move);
	return isBack ? stolen - rings : rings;
}

// Where a wave starts, for waves next to each other. Random, but never nearly the same as the next one. In wavelengths.
const phaseOf = (index: number, seed: number) => index * 0.382 + hash(index, 0, seed) * 0.25;

// Plots of the skyline, seen from above. Every letter is a building of 1 to 4 columns, straight or in an L. Dots are ground.
const plots = [
	["aaab", "cddb", "cdeb", "cff."],
	["abbb", "aacd", "eecd", "e.ff"],
	["abbc", "adbc", "addc", "eeee"],
	["abcc", "abbc", "dde.", "dfee"],
].map((rows) => ({ rows, count: new Set(rows.join("").replace(/\./g, "")).size }));

// How many cubes high the building on this column is. The buildings of a plot take turns: whenever one starts to sink to
// the ground, another one starts to rise. The place stays empty for a moment, and then gets a building of another height.
function floorsAt(x: number, y: number, now: number, seed: number) {
	const plotY = Math.floor(y / 4);
	const shiftedX = x + plotY * 2; // rows of plots are shifted, so they don't look like a grid
	const plotX = Math.floor(shiftedX / 4);
	const chance = (i: number) => hash(plotX, plotY, seed + 1000 * i);
	// Mirrored and turned at random, for more variety.
	const cellX = chance(1) < 0.5 ? shiftedX - plotX * 4 : 3 - shiftedX + plotX * 4;
	const cellY = chance(2) < 0.5 ? y - plotY * 4 : 3 - y + plotY * 4;
	const { rows, count } = plots[Math.floor(chance(3) * plots.length)];
	const name = chance(4) < 0.5 ? rows[cellY][cellX] : rows[cellX][cellY];
	if (name === ".") return 0;
	const { floors, extra, cycle, move } = skyline;
	const building = name.charCodeAt(0) - 97;
	const duration = mix(cycle.min, cycle.max, chance(6));
	const turns = now / duration + chance(7) - building / count;
	const turn = Math.floor(turns);
	const age = (turns - turn) * duration; // since it started to rise (ms)
	const sinksAt = (duration * (count - 2)) / count; // exactly when another one starts to rise
	// Neighbours in a plot mostly have different heights, and so does the next building in the same place.
	const own = floors[(building + turn + Math.floor(chance(5) * floors.length)) % floors.length];
	const height = own + Math.floor(hash(plotX * 8 + building, plotY, seed + turn) * (extra + 1));
	const moveTime = move.least + move.perFloor * height;
	return height * (ease(age / moveTime) - ease((age - sinksAt) / moveTime));
}

// From 0 to 1 for every column. The middle one is 0, 0. x goes down to the right, and y down to the left.
// The time is in periods, and goes backwards for the other direction.
const shapes = {
	// Slower than the others, as these waves are longer.
	rings: (x: number, y: number, time: number, { length }: Look) => swing(Math.hypot(x, y) / length - time * 0.8),
	// Square waves, which look like diamonds from here. A bit slower than the others.
	diamonds: (x: number, y: number, time: number, { length }: Look) =>
		zigzag(Math.max(Math.abs(x), Math.abs(y)) / length - time * 0.7),
	// A grid of stepped pyramids on flat ground, made of square rings that always move as one. Some steal rings from
	// their neighbours and give them back.
	pyramids: (x: number, y: number, time: number, { height, start, seed }: Look) => {
		const { steps, slope, spacing, wave, period: periods, shift } = pyramids;
		const now = Math.abs(time) * period;
		const stolen = stolenRings(now - start);
		const heightOf = (column: number, row: number) => {
			const isLarge = column % 2 === 0 && row % 2 === 0;
			const ring = Math.max(Math.abs(x - column * spacing), Math.abs(y - row * spacing)); // 0 is the top
			const level = steps + (isLarge ? stolen : -stolen) - ring; // how many rings up this one is
			if (level <= 0) return 0;
			// Every pyramid has its own speed, and the wave goes up in some and down in others.
			const chance = (i: number) => hash(column, row, seed + 1000 * i);
			const turns = now / mix(periods.min, periods.max, chance(1)) + chance(2);
			const offset = wave * Math.sin((turns + (chance(3) < 0.5 ? shift : -shift) * ring) * 2 * Math.PI);
			return level * slope + offset * Math.min(level, 1);
		};
		// The nearest pyramid, or the nearest large one, which can reach into the place of its neighbours.
		const nearest = heightOf(Math.round(x / spacing), Math.round(y / spacing));
		const large = heightOf(Math.round(x / spacing / 2) * 2, Math.round(y / spacing / 2) * 2);
		return Math.max(nearest, large) / height;
	},
	// Straight, sharp ridges from the top to the bottom of the screen. Every row of columns goes up and down over them in
	// a zigzag line. Sine waves run along the ridges and make them higher and lower, differently for each.
	ridges: (x: number, y: number, time: number, { seed }: Look) => {
		const { side, height, wave, length, period: duration } = ridges;
		const ridge = Math.round((x - y) / (2 * side));
		const up = 1 - Math.abs(x - y - ridge * 2 * side) / side; // 0 in a valley, 1 on the ridge
		const turns = (x + y) / length - (time * period) / duration + phaseOf(ridge, seed);
		return (up * (height + wave * Math.sin(turns * 2 * Math.PI))) / (height + wave);
	},
	// Long staircases that go down to the left, each far below the one before. Every column is a step. The ground itself
	// goes down like that (see slopesOf), and this adds the waves and makes
	// every staircase a bit steeper or flatter, and higher or lower.
	stairs: (x: number, y: number, time: number, { seed }: Look) => {
		const { vary, uneven, length: lengths, period: periods, steepness } = stairs;
		const chance = (i: number) => hash(x, i, seed);
		const place = phaseOf(x, seed);
		const length = mix(lengths.min, lengths.max, place - Math.floor(place)); // never nearly the same as the next one
		const wave = (mix(steepness.min, steepness.max, chance(1)) * length) / (2 * Math.PI);
		const direction = x % 2 ? -1 : 1; // the opposite of the staircases next to it
		const passed = (Math.abs(time) * period) / mix(periods.min, periods.max, chance(2));
		const turns = y / length - passed * direction + chance(3);
		const tilt = vary * (2 * chance(5) - 1) * y; // around the middle, so staircases drift apart towards the edges
		return (tilt + uneven * chance(4) + wave * Math.sin(turns * 2 * Math.PI) + highestStairWave) / heightOfStairs;
	},
	// A regular grid of flat plateaus, with stairs in between. The columns stay where they are, but rise and sink so that
	// all plateaus steadily move along one side of the grid, from each place to the next.
	valley: (x: number, y: number, time: number, { height }: Look) => {
		const moved = valleyMoved(time * period);
		return (valleyAt(x, moved) + valleyAt(y, 0) + plateauAt(x, y, moved) + valley.raised) / height;
	},
	// Buildings packed closely together, with hardly any ground in between. All columns of a building move as one.
	skyline: (x: number, y: number, time: number, { seed, height }: Look) =>
		floorsAt(x, y, Math.abs(time) * period, seed) / height,
	// Every third column rises by one cube, then the next third, then the rest, and then they sink in the same order.
	// With the illusion, every step turns some of the cubes inside out. In between, all columns are roughly
	// equally high for a moment, which is nearly a plain grid.
	cubes: (x: number, y: number, time: number, { seed }: Look) => {
		const { step, overlap, grid, late, away } = cubes;
		const half = 2 + grid; // steps from one plain grid to the next
		const angle = hash(1, 0, seed) * 2 * Math.PI;
		const distance = mix(away.min, away.max, hash(2, 0, seed));
		// Where this column is on the screen, in cubes. Rows are further apart than columns.
		const across = ((x - y) * Math.sqrt(3)) / 2 - Math.cos(angle) * distance;
		const down = (x + y) * 1.5 - Math.sin(angle) * distance;
		const steps = (time * period - Math.hypot(across, down) * late) / step;
		const turn = (((x - y) % 3) + 3) % 3;
		return ease(((zigzag((steps - turn) / (2 * half)) - 0.5) * half) / (1 + overlap) + 0.5);
	},
};

// How many columns all plateaus have moved over by at this time (ms). They wait at every whole number.
function valleyMoved(time: number) {
	const { move, pause } = valley;
	const turns = time / (pause + move);
	const turn = Math.floor(turns);
	return turn + ease(((turns - turn) * (pause + move) - pause) / move);
}

// How high the columns of the valley are above the sloping ground, in one direction, while nothing moves.
const restingValley = valley.drops.map((_, i) => {
	const dropped = valley.drops.slice(0, i).reduce((sum, drop) => sum + drop, 0);
	return i * valley.slope - dropped;
});
const lowestValley = Math.min(...restingValley);
const heightOfValley = 2 * (Math.max(...restingValley) - lowestValley + valley.raised);

// The height of one column, from 0, after all plateaus have moved over by this many. All columns move at the same time:
// while one rises to join a plateau, the one on the other side sinks.
function valleyAt(column: number, moved: number) {
	const whole = Math.floor(moved);
	const count = restingValley.length;
	const at = (i: number) => restingValley[((i % count) + count) % count];
	return mix(at(column - whole), at(column - whole - 1), moved - whole) - lowestValley;
}

// How much higher or lower this column is if it's part of a plateau, after all have moved over by this many.
function plateauAt(x: number, y: number, moved: number) {
	const whole = Math.floor(moved);
	return mix(restingPlateauAt(x - whole, y), restingPlateauAt(x - whole - 1, y), moved - whole);
}

// The same while nothing moves. Plateaus are the first three columns of every repeat, in both directions.
function restingPlateauAt(x: number, y: number) {
	const count = valley.drops.length;
	const column = Math.floor(x / count);
	const row = Math.floor(y / count);
	if (x - column * count > 2 || y - row * count > 2) return 0;
	return (column + row) % 2 ? -valley.raised : valley.raised;
}

const highestStairWave = (stairs.steepness.max * stairs.length.max) / (2 * Math.PI);
const heightOfStairs = stairs.uneven + 2 * highestStairWave;

// From one top to the next, in columns.
const lengths: Partial<Record<Shape, { min: number; max: number }>> & { other: { min: number; max: number } } = {
	rings: { min: 8, max: 10 }, // a bit longer, for gentler slopes
	other: { min: 5, max: 9 },
};

// How much lower the next column is, down to the right (x) and down to the left (y), and how much y varies.
function slopesOf({ shape, slope }: Look) {
	if (shape === "stairs") return { x: stairs.between, y: stairs.drop, vary: stairs.vary };
	if (shape === "valley") return { x: valley.slope, y: valley.slope, vary: 0 }; // its plateaus are only flat with this one
	return { x: slope, y: slope, vary: 0 };
}

// The look at this place in the order, which goes round and round.
function lookAt(place: number, start: number): Look {
	return lookOf(order[(place + order.length) % order.length], start);
}

const placeOf = ({ shape }: Look) => order.indexOf(shape);

function heightFor(shape: Shape) {
	if (shape === "pyramids") return (pyramids.steps + pyramids.stolen) * pyramids.slope + pyramids.wave;
	if (shape === "skyline") return skyline.height;
	if (shape === "ridges") return ridges.height + ridges.wave;
	if (shape === "stairs") return heightOfStairs;
	if (shape === "valley") return heightOfValley;
	if (shape === "cubes") return 1;
	return Math.round(random(shape === "rings" ? 3 : 2, 4));
}

function lookOf(shape: Shape, start: number): Look {
	let ownSlope = random(slope.min, slope.max);
	if (["skyline", "pyramids"].includes(shape)) ownSlope = 0; // so roofs, steps and the ground are flat
	if (shape === "valley") ownSlope = valley.slope;
	if (shape === "ridges") ownSlope = ridges.slope;
	if (shape === "cubes") ownSlope = 1; // so every face has the same size, for the illusion
	const { min, max } = lengths[shape] ?? lengths.other;
	return {
		shape,
		height: heightFor(shape),
		length: Math.round(random(min, max)),
		direction: Math.random() < 0.5 ? -1 : 1,
		seed: Math.floor(Math.random() * 1000),
		slope: ownSlope,
		start,
	};
}

// Rests at whole numbers, and moves faster in between. Keeps everything in the same order.
const restAtWhole = (value: number) => value - (rest * Math.sin(value * 2 * Math.PI)) / (2 * Math.PI);

function heightAt(look: Look, x: number, y: number, now: number) {
	const height = shapes[look.shape](x, y, (now / period) * look.direction, look) * look.height;
	const isSmooth = ["pyramids", "ridges", "stairs", "valley", "cubes", "skyline"].includes(look.shape); // columns that rest would spoil these
	return (isSmooth ? height : restAtWhole(height)) - look.height / 2; // around 0, to stay in the middle
}

// Logs the shape whenever it starts or stops changing, to see which one is which.
let logged = "";
function logShape({ from, to }: Blocks, progress: number) {
	const text = progress <= 0 ? from.shape : progress >= 1 ? to.shape : `${from.shape} → ${to.shape}`;
	if (text === logged) return;
	logged = text;
	console.log(`blocks: ${text}`);
}

// Shows this look for a while, and then turns it into the next one.
function sceneFrom(from: Look, now: number): Blocks {
	const start = now + random(pause.min, pause.max);
	const to = lookAt(placeOf(from) + 1, start);
	const duration = [from.shape, to.shape].includes("stairs") ? change.stairs : change.normal;
	return { pattern: "blocks", from, to: { ...to, start: start + duration }, start, duration };
}

export const blocks: Pattern<Blocks> = {
	name: "blocks",
	items: surface.items,
	grouped: true,

	next(current, now) {
		if (current && now < current.start + current.duration) return null;
		return sceneFrom(current ? current.to : lookAt(Math.floor(Math.random() * order.length), now), now);
	},

	// Through the same order, in both directions.
	step({ from, to, start, duration }, now, direction) {
		const look = now < start + duration / 2 ? from : to;
		return sceneFrom(lookAt(placeOf(look) + direction, now), now);
	},

	draw(scene, now, view) {
		const { from, to, start, duration } = scene;
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.base);
		const context = surface.begin(view);
		const progress = ease((now - start) / duration);
		logShape(scene, progress);
		const size = cubeSize * (blockSize / normalSize);
		const fromSlopes = slopesOf(from);
		const toSlopes = slopesOf(to);
		const slopeX = mix(fromSlopes.x, toSlopes.x, progress);
		const slopeY = mix(fromSlopes.y, toSlopes.y, progress);
		const highest = mix(from.height, to.height, progress) / 2;
		const halfWidth = (size * Math.sqrt(3)) / 2; // of a top on the screen
		const halfHeight = size / 2;

		// Columns behind each other are x + y rows from the middle, and x - y columns from it, on the screen.
		// Every row is this much lower on the screen, before adding the heights, and every column to the right too.
		const rowStep = halfHeight + ((slopeX + slopeY) / 2) * size;
		const columnStep = ((slopeX - slopeY) / 2) * size;
		const margin = highest * size + halfHeight;
		// Only the columns that this screen can see.
		const firstColumn = Math.floor(view.x / halfWidth) - 1;
		const lastColumn = Math.ceil((view.x + view.width) / halfWidth) + 1;
		const edges = [(firstColumn - 1) * columnStep, (lastColumn + 1) * columnStep];
		// Some staircases are steeper or flatter, which moves columns by up to this much for every row and column from the middle.
		const lean = (mix(fromSlopes.vary, toSlopes.vary, progress) / 2) * size;
		const sideLean = lean * Math.max(Math.abs(firstColumn - 1), Math.abs(lastColumn + 1));
		const top = view.y - margin - sideLean - Math.max(...edges);
		const bottom = view.y + view.height + margin + sideLean - Math.min(...edges);
		const firstRow = Math.floor(top / (rowStep + Math.sign(top) * lean));
		const lastRow = Math.ceil(bottom / (rowStep - Math.sign(bottom) * lean));

		const heightOf = (row: number, column: number) => {
			const x = (row + column) / 2;
			const y = (row - column) / 2;
			const height = progress < 1 ? heightAt(from, x, y, now) : 0;
			return progress > 0 ? mix(height, heightAt(to, x, y, now), progress) : height;
		};
		// Where the middle of a top is on the screen. The next row is worked out first, as faces end there.
		const topsOf = (row: number) => {
			const tops: number[] = [];
			for (let column = firstColumn - 1; column <= lastColumn + 1; column++)
				tops.push((row + column) % 2 ? 0 : row * rowStep + column * columnStep - heightOf(row, column) * size);
			return tops;
		};

		// From back to front. Columns in the same row never overlap, so each colour is a single path.
		let tops = topsOf(firstRow);
		for (let row = firstRow; row <= lastRow; row++) {
			const nextTops = topsOf(row + 1);
			const left = new Path2D();
			const right = new Path2D();
			const top = new Path2D();
			const accent = new Path2D();
			for (let i = 1; i < tops.length - 1; i++) {
				const column = firstColumn - 1 + i;
				if ((row + column) % 2) continue;
				const x = column * halfWidth;
				const y = tops[i];
				// Down to the top of the column in front of it. If that one is higher, it hides the face.
				const leftDepth = nextTops[i - 1] - halfHeight - y;
				const rightDepth = nextTops[i + 1] - halfHeight - y;
				// Everything reaches a little under what's drawn after it, or hairlines would show in between.
				if (leftDepth > 0) {
					left.moveTo(x - halfWidth - overlap, y); // any higher would stick out at the corner
					left.lineTo(x + overlap, y + halfHeight - overlap);
					left.lineTo(x + overlap, y + halfHeight + leftDepth + overlap);
					left.lineTo(x - halfWidth - overlap, y + leftDepth + overlap);
				}
				if (rightDepth > 0) {
					right.moveTo(x + halfWidth + overlap, y);
					right.lineTo(x, y + halfHeight - overlap);
					right.lineTo(x, y + halfHeight + rightDepth + overlap);
					right.lineTo(x + halfWidth + overlap, y + rightDepth + overlap);
				}
				addDiamond(top, x, y, halfWidth, halfHeight, overlap);
				const open = sparkleAt((row + column) / 2, (row - column) / 2, now) * sparkle.size;
				if (open > 0) addDiamond(accent, x, y, halfWidth * open, halfHeight * open);
			}
			for (const [path, color] of [
				[left, colors.darker],
				[right, colors.base],
				[top, colors.lightest],
			] as const) {
				context.fillStyle = color;
				context.fill(path);
			}
			context.fillStyle = colors.accent;
			context.fill(accent);
			tops = nextTops;
		}
	},
};

// Reaches this much further up and down, with the edges still at the same angle. So those of level tops form one straight
// line, without notches.
function addDiamond(path: Path2D, x: number, y: number, halfWidth: number, halfHeight: number, extra = 0) {
	path.moveTo(x - halfWidth, y - extra);
	path.lineTo(x, y - halfHeight - extra);
	path.lineTo(x + halfWidth, y - extra);
	path.lineTo(x + halfWidth, y + extra);
	path.lineTo(x, y + halfHeight + extra);
	path.lineTo(x - halfWidth, y + extra);
	path.closePath();
}

// How far the accent on a column is open, from 0 to 1. Each has its own time to open, and most stay closed.
function sparkleAt(x: number, y: number, now: number) {
	const time = now / sparkle.period + hash(x, y, 0);
	const turn = Math.floor(time);
	return hash(x, y, turn) < sparkle.chance ? swing(time - turn) : 0;
}
