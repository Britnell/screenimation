// Thick bands that wind over all screens as one big network of loops. The plane is a grid of tiles, and each tile has
// two quarter circles that connect the middles of its edges. That's always a perfect fit, whichever way a tile is
// turned, so a band that leaves one phone comes back in on the next.
// Waves travel over the screens. Each one brings a new arrangement of the tiles, such as a maze, nested rings
// or zigzags: where its front passes, the tiles that are different make a quarter turn, and the loops reconnect.
// Dashes flow along the bands all the time, from tile to tile and from phone to phone.
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Point = { x: number; y: number };
// Which way every tile is turned. Tiles count from the origin of the shared canvas.
type Arrangement = {
	kind: "blocks" | "rows" | "columns" | "diagonals";
	size: number; // of the groups that are turned the same way, in tiles
	shiftX: number; // moves the groups, in tiles
	shiftY: number;
	stray: number; // the share of tiles that are turned the other way, at random: 0 is neat and 0.5 is a maze
	seed: number; // decides which ones
};
type Wave = Arrangement & {
	shape: "circle" | "diamond" | "line";
	x: number; // where it starts, in the same coordinates as the screens
	y: number;
	angle: number; // the direction of a line, in radians
	speed: number; // px per second
	start: number; // in server time (ms)
	turn: number; // how long each tile takes to turn (ms)
	clockwise: boolean;
};
type Tracks = {
	pattern: "tracks";
	tile: number; // size of the tiles (px)
	// In order. In the first one the bands grow in, unless that was long ago. Tiles turn in the others.
	waves: Wave[];
};

const tileSize = { min: 118, max: 146 }; // px, random for every run
const waveSpeed = { min: 65, max: 110 }; // px per second
const firstWaveTime = 4500; // at most, to reach every screen (ms)
const turnTime = { min: 2600, max: 4200 }; // ms
const pause = { min: 300, max: 2500 }; // between two waves, for the tile where they are closest (ms)
const notice = 800; // gives every screen time to receive a wave (ms)
const firstDecision = 1500; // how long after the start of a wave the next one is chosen (ms)
// If screens are far apart, waves from opposite sides leave some of them without any for long. So rather choose
// one that doesn't, unless it then turns too few or too many tiles.
const acceptableRest = 15_000; // ms
const restCost = 200_000; // ms of rest that's as bad as missing the share of turning tiles completely
const turning = { min: 0.3, max: 0.8 }; // the share of tiles on every screen that a wave has to turn

const flowSpeed = 0.038; // of the dashes, in px per ms
// Fractions of the tile size. The first two slowly change in time, each in its own period (ms).
const bandWidth = { min: 0.34, max: 0.41, period: 97_000 }; // wider than 0.41 and the two in a tile touch
const laneWidth = { min: 0.12, max: 0.26, period: 151_000 }; // the darker middle of the band
const dashWidth = 0.09;

const surface = createSurface();
const mod = (value: number, size: number) => ((value % size) + size) % size;
const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const pick = <T>(options: T[]) => options[Math.floor(Math.random() * options.length)];

// A number from 0 up to 1 that looks random, but is always the same for the same tile and seed.
function hash(column: number, row: number, seed: number) {
	let value = Math.imul(column, 374761393) ^ Math.imul(row, 668265263) ^ Math.imul(seed, 1274126177);
	value = Math.imul(value ^ (value >>> 13), 1103515245);
	value = Math.imul(value ^ (value >>> 15), 2654435761);
	return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

// False: the quarter circles are around the top right and bottom left corners. True: around the other two.
function isTurned({ kind, size, shiftX, shiftY, stray, seed }: Arrangement, column: number, row: number) {
	const x = column + shiftX;
	const y = row + shiftY;
	const group = {
		blocks: Math.floor(x / size) + Math.floor(y / size),
		rows: Math.floor(y / size),
		columns: Math.floor(x / size),
		diagonals: Math.floor((x + y) / size),
	}[kind];
	return (mod(group, 2) === 1) !== hash(column, row, seed) < stray;
}

// When the front reaches the middle of a tile, in server time.
function arrival(wave: Wave, column: number, row: number, tile: number) {
	const x = (column + 0.5) * tile - wave.x;
	const y = (row + 0.5) * tile - wave.y;
	const distance = {
		circle: Math.hypot(x, y),
		diamond: (Math.abs(x) + Math.abs(y)) * Math.SQRT1_2,
		line: x * Math.cos(wave.angle) + y * Math.sin(wave.angle),
	}[wave.shape];
	return wave.start + (distance / wave.speed) * 1000;
}

// The tiles in a part of the shared canvas, in absolute coordinates.
function tilesIn({ x, y, width, height }: Box, tile: number, margin = 0) {
	const tiles: { column: number; row: number }[] = [];
	for (let row = Math.floor((y - margin) / tile); row * tile < y + height + margin; row++)
		for (let column = Math.floor((x - margin) / tile); column * tile < x + width + margin; column++)
			tiles.push({ column, row });
	return tiles;
}

function randomArrangement(): Arrangement {
	const kind = pick<Arrangement["kind"]>(["blocks", "blocks", "rows", "columns", "diagonals"]);
	return {
		kind,
		size: Math.floor(random(kind === "blocks" ? 1 : 2, 5)),
		shiftX: Math.floor(random(0, 10)),
		shiftY: Math.floor(random(0, 10)),
		stray: pick([0, 0.08, 0.2, 0.5]),
		seed: Math.floor(random(0, 1e6)),
	};
}

function randomWave(start: number): Wave {
	const screen = pick(layout.screens);
	const angle = random(0, 2 * Math.PI);
	const shape = pick<Wave["shape"]>(["circle", "circle", "diamond", "line"]);
	let x = screen.x + random(0.1, 0.9) * screen.width;
	let y = screen.y + random(0.1, 0.9) * screen.height;
	if (shape === "line") {
		// It comes in over the first corner it meets, of any screen.
		const along = (point: Point) => point.x * Math.cos(angle) + point.y * Math.sin(angle);
		const corners = layout.screens.flatMap((screen) => [
			{ x: screen.x, y: screen.y },
			{ x: screen.x + screen.width, y: screen.y },
			{ x: screen.x, y: screen.y + screen.height },
			{ x: screen.x + screen.width, y: screen.y + screen.height },
		]);
		({ x, y } = corners.reduce((first, corner) => (along(corner) < along(first) ? corner : first)));
	}
	return {
		...randomArrangement(),
		shape,
		x: Math.round(x),
		y: Math.round(y),
		angle,
		speed: random(waveSpeed.min, waveSpeed.max),
		start,
		turn: random(turnTime.min, turnTime.max),
		clockwise: Math.random() < 0.5,
	};
}

// Lets the bands grow in. Faster than other waves, so no screen stays empty for long.
function firstWave(tile: number, now: number): Wave {
	const wave = randomWave(now + notice);
	const tiles = layout.screens.flatMap((screen) => tilesIn(screen, tile));
	const longest = Math.max(...tiles.map(({ column, row }) => arrival(wave, column, row, tile))) - wave.start;
	return { ...wave, speed: wave.speed * Math.max(longest / firstWaveTime, 1) };
}

// How far the share of tiles that turn is from what's wanted, on the screen where that's worst.
function misfit(previous: Wave, next: Wave, tile: number) {
	const misses = layout.screens.map((screen) => {
		const tiles = tilesIn(screen, tile);
		const changed = tiles.filter(
			({ column, row }) => isTurned(previous, column, row) !== isTurned(next, column, row),
		).length;
		const share = changed / tiles.length;
		return Math.max(turning.min - share, share - turning.max, 0);
	});
	return Math.max(...misses);
}

function nextWave(previous: Wave, tile: number, now: number): Wave {
	const tiles = layout.screens.flatMap((screen) => tilesIn(screen, tile, tile));
	const options = Array.from({ length: 12 }, () => {
		const wave = randomWave(0);
		// As soon as possible, but it can't overtake the one before it.
		const waits = tiles.map(
			({ column, row }) =>
				arrival(previous, column, row, tile) + previous.turn - arrival(wave, column, row, tile),
		);
		const start = Math.max(now + notice, Math.max(...waits) + random(pause.min, pause.max));
		const longestRest = start - Math.min(...waits); // of any tile
		const cost = misfit(previous, wave, tile) * restCost + Math.max(longestRest, acceptableRest);
		return { wave: { ...wave, start }, cost };
	});
	return options.reduce((best, option) => (option.cost < best.cost ? option : best)).wave;
}

// Has it passed every tile on every screen?
const isDone = (wave: Wave, tile: number, now: number) =>
	layout.screens.every((screen) =>
		tilesIn(screen, tile, tile).every(({ column, row }) => arrival(wave, column, row, tile) + wave.turn < now),
	);

// What a tile looks like now.
type Look = {
	turned: boolean; // or was, if it's turning
	grown: number; // how much of its bands is there, from 0 to 1
	turn: { start: number; duration: number; clockwise: boolean } | null;
};
function lookOf({ waves, tile }: Tracks, column: number, row: number, now: number): Look {
	let start = arrival(waves[0], column, row, tile);
	const grown = ease((now - start) / waves[0].turn);
	let turned = isTurned(waves[0], column, row);
	let end = start + waves[0].turn;
	for (const wave of waves.slice(1)) {
		// Can only be too early if a screen has moved, but then it still waits for its turn.
		start = Math.max(arrival(wave, column, row, tile), end);
		if (now < start) break;
		const next = isTurned(wave, column, row);
		if (next === turned) continue;
		end = start + wave.turn;
		if (now < end) return { turned, grown, turn: { start, duration: wave.turn, clockwise: wave.clockwise } };
		turned = next;
	}
	return { turned, grown, turn: null };
}

const widthAt = ({ min, max, period }: typeof bandWidth, now: number) =>
	min + ((max - min) * (1 + Math.sin((now / period) * 2 * Math.PI))) / 2;

type Dash = { length: number; at: number; color: string }; // px. At is where on the band it is, to space them out

// Dashes flow in through the top and bottom of even tiles and out through the sides, and the other way round
// in odd tiles. That fits for every tile, whichever way it's turned. The distance from edge to edge is the same for all,
// so the dashes always meet up too, as long as they repeat after two tiles.
const flowOffset = (odd: boolean, dash: Dash, arc: number, now: number) =>
	(odd ? arc : 0) + dash.at - mod(flowSpeed * now, 2 * arc);

// A quarter turn makes a band run against the flow. So while it turns, its dashes slow down and go back, in such a way
// that they fit again on both sides.
function turningOffset(
	odd: boolean,
	dash: Dash,
	arc: number,
	now: number,
	{ start, duration }: NonNullable<Look["turn"]>,
) {
	const from = flowOffset(odd, dash, arc, start);
	const to = dash.length - arc - flowOffset(odd, dash, arc, start + duration);
	const change = mod(to - from + arc, 2 * arc) - arc; // the shortest way, as it repeats
	const t = clamp((now - start) / duration);
	// A cubic curve that starts and ends at the speed of the flow.
	return from + change * t * t * (3 - 2 * t) - flowSpeed * duration * t * (1 - t);
}

// One of the two bands in a tile: part of a circle around a corner of the tile, in the direction of the flow.
type Band = { x: number; y: number; from: number; to: number; clockwise: boolean };
type Tile = { bands: Band[]; odd: boolean; grown: number; turn: Look["turn"] };

function tileAt(scene: Tracks, column: number, row: number, now: number): Tile {
	const { tile } = scene;
	const { turned, grown, turn } = lookOf(scene, column, row, now);
	const odd = mod(column + row, 2) === 1;
	const angle = turn ? (ease((now - turn.start) / turn.duration) * (turn.clockwise ? 1 : -1) * Math.PI) / 2 : 0;
	const clockwise = turned !== odd;
	const half = ((clockwise ? 1 : -1) * grown * Math.PI) / 4; // they grow from their middle
	const bands = [0, Math.PI].map((side) => {
		const corner = (turned ? Math.PI / 4 : -Math.PI / 4) + side + angle; // the direction it's in
		const middle = corner + Math.PI;
		return {
			x: (column + 0.5) * tile + Math.cos(corner) * tile * Math.SQRT1_2 - layout.bounds.x,
			y: (row + 0.5) * tile + Math.sin(corner) * tile * Math.SQRT1_2 - layout.bounds.y,
			from: middle - half,
			to: middle + half,
			clockwise,
		};
	});
	return { bands, odd, grown, turn };
}

function strokeBands(context: CanvasRenderingContext2D, tiles: Tile[], radius: number) {
	context.beginPath();
	for (const { bands } of tiles)
		for (const { x, y, from, to, clockwise } of bands) {
			context.moveTo(x + Math.cos(from) * radius, y + Math.sin(from) * radius);
			context.arc(x, y, radius, from, to, !clockwise);
		}
	context.stroke();
}

function strokeDashes(context: CanvasRenderingContext2D, tiles: Tile[], radius: number, dash: Dash, now: number) {
	const arc = (radius * Math.PI) / 2; // the length of a band in one tile
	context.strokeStyle = dash.color;
	context.setLineDash([dash.length, 2 * arc - dash.length]);
	for (const odd of [false, true]) {
		context.lineDashOffset = flowOffset(odd, dash, arc, now);
		strokeBands(
			context,
			tiles.filter((tile) => tile.odd === odd && !tile.turn && tile.grown === 1),
			radius,
		);
	}
	// These each have their own offset.
	for (const tile of tiles) {
		if (tile.turn) context.lineDashOffset = turningOffset(tile.odd, dash, arc, now, tile.turn);
		else if (tile.grown > 0 && tile.grown < 1)
			context.lineDashOffset = flowOffset(tile.odd, dash, arc, now) + (arc * (1 - tile.grown)) / 2;
		else continue;
		strokeBands(context, [tile], radius);
	}
	context.setLineDash([]);
}

export const tracks: Pattern<Tracks> = {
	name: "tracks",
	items: surface.items,

	next(current, now) {
		if (!current) {
			const tile = Math.round(random(tileSize.min, tileSize.max));
			return { pattern: "tracks", tile, waves: [firstWave(tile, now)] };
		}
		const { waves, tile } = current;
		const last = waves[waves.length - 1];
		if (now < last.start + firstDecision) return null;
		// Once a wave has passed everywhere, the ones before it no longer matter.
		const done = waves.map((wave) => isDone(wave, tile, now)).lastIndexOf(true);
		return { ...current, waves: [...waves.slice(Math.max(done, 0)), nextWave(last, tile, now)] };
	},

	draw(scene, now, view) {
		const { tile } = scene;
		const colors = palette(hue);
		background.fillColor = colors.darker as any;
		const context = surface.begin(view);
		const { bounds } = layout;
		const radius = tile / 2;
		const arc = (radius * Math.PI) / 2;

		// Turning tiles stick out a little, so those just outside the screen matter too.
		const area = { ...view, x: view.x + bounds.x, y: view.y + bounds.y };
		const tiles = tilesIn(area, tile, tile * 0.25)
			.map(({ column, row }) => tileAt(scene, column, row, now))
			.filter(({ grown }) => grown > 0);
		context.lineCap = "round";
		// Every layer goes over all tiles before the next one, so they merge into one band without seams.
		const layers = [
			{ color: colors.lighter, width: widthAt(bandWidth, now) },
			{ color: colors.base, width: widthAt(laneWidth, now) },
		];
		for (const { color, width } of layers) {
			context.strokeStyle = color;
			context.lineWidth = width * tile;
			strokeBands(context, tiles, radius);
		}
		context.lineWidth = dashWidth * tile;
		strokeDashes(context, tiles, radius, { length: arc * 0.75, at: 0, color: colors.lightest }, now);
		strokeDashes(context, tiles, radius, { length: arc * 0.2, at: arc * -1.27, color: colors.accent }, now);
	},
};
