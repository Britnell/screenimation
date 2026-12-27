// A cloth of thick strands, woven over and under each other. Waves keep going through it: one by one, strands are
// pulled out and replaced. The end of the old one slides away over the screen, and right behind it follows the tip of
// the new one, in another colour, which goes over and under others than the old one did. So plain weave turns into
// twill, herringbone or diamonds, and the colours into stripes, checks or houndstooth.
// It's always clear which strand is on top: the lower one is darker right next to it.
// Meanwhile the whole cloth very slowly turns. Every screen shows its own cloth around its own middle.
import paper from "paper";
import { palette, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";
import { createSurface } from "../surface";

type Shade = "darker" | "base" | "lighter" | "lightest" | "accent";
type Move = { from: number; to: number; start: number; duration: number }; // times in ms, start in server time
// The strands that go across are called weft, and those that go down are called warp.
type Direction = "weft" | "warp";
// One set of strands, replacing all earlier ones in the same direction.
type Wave = {
	direction: Direction;
	structure: string; // which strands go over which
	colors: Shade[]; // of the strands, over and over
	start: number; // when the gap in the middle strand passes the middle of the screen, in server time (ms)
	order: "outwards" | "forwards" | "backwards"; // from the middle strand to both sides, or from one side to the other
	delay: number; // between one strand and the next (ms)
	side: 1 | -1; // which way the strands slide
};
type Weave = {
	pattern: "weave";
	waves: Wave[]; // in order. The first of each direction has finished
	turn: Move; // of the whole cloth, in degrees
};

const pitch = 70; // between the middles of two strands, in CSS pixels
const width = 52; // of a strand, in CSS pixels
const shadow = 11; // how far a lower strand is darker on both sides of the upper one, in CSS pixels
const seam = 1; // how far an upper strand is drawn beyond the lower one, or a thin line shows there, in CSS pixels
const gap = 120; // between the old and the new strand, in CSS pixels. Has to be wider than a strand
const speed = 85; // of the ends of strands, in pixels per second
const delays = { min: 450, max: 1000 };
const notice = { min: 800, max: 4000 }; // before anything of a wave shows (ms), so every screen receives it in time
const distanceBetween = 300; // from one gap in a strand to the next, at least, in CSS pixels
const turning = { min: 30_000, max: 50_000 };
const maxTurn = 45; // degrees, to either side

// Whether the warp is on top where a row and a column cross. Both are 0 in the middle, and negative before it.
const modulo = (value: number, size: number) => ((value % size) + size) % size;
const structures: Record<string, (row: number, column: number) => boolean> = {
	plain: (row, column) => modulo(row + column, 2) === 0,
	basket: (row, column) => modulo(Math.floor(row / 2) + Math.floor(column / 2), 2) === 0,
	twill: (row, column) => modulo(row + column, 4) < 2,
	satin: (row, column) => modulo(row * 2 + column, 5) === 0,
	herringbone: (row, column) => modulo(row + Math.abs(modulo(column, 8) - 4), 4) < 2,
	zigzag: (row, column) => modulo(column + Math.abs(modulo(row, 8) - 4), 4) < 2,
	diamond: (row, column) => modulo(Math.abs(row) + Math.abs(column), 4) < 2,
};
// One colour, or groups that make stripes in one direction, and checks or houndstooth in both.
const colorings: Shade[][] = [
	["lighter"],
	["lightest"],
	["base", "lighter"],
	["lighter", "lighter", "lightest", "lightest"],
	["base", "base", "lightest", "lightest"],
	["base", "base", "base", "base", "lightest", "lightest", "lightest", "lightest"],
	["darker", "darker", "darker", "lighter", "lighter", "lighter"],
	["lighter", "lighter", "lighter", "lighter", "lighter", "accent"],
];

const surface = createSurface();

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const valueAt = ({ from, to, start, duration }: Move, time: number) =>
	from + (to - from) * ease((time - start) / duration);
const pick = <T>(options: readonly T[]) => options[Math.floor(Math.random() * options.length)];

// How much later than the middle strand another one is replaced (ms).
function lateness({ order, delay }: Wave, strand: number) {
	if (order === "outwards") return Math.abs(strand) * delay;
	return (order === "forwards" ? strand : -strand) * delay;
}

// When the gap in a strand passes a place along it, in pixels from the middle.
const passingTime = (wave: Wave, strand: number, place: number) =>
	wave.start + lateness(wave, strand) + ((place * wave.side) / speed) * 1000;

// --- Drawing ---

// Part of a strand that hasn't got a gap in it.
type Piece = { from: number; to: number; color: Shade };

// What there is of one strand, up to a distance from the middle. Goes from the newest wave to the oldest.
function piecesOf(waves: Wave[], strand: number, reach: number, now: number): Piece[] {
	const pieces: Piece[] = [];
	let [from, to] = [-reach, reach]; // the part that hasn't been replaced by the waves so far
	for (let i = waves.length - 1; i >= 0 && from < to; i--) {
		const wave = waves[i];
		const place = ((now - wave.start - lateness(wave, strand)) / 1000) * speed * wave.side; // of the gap
		const color = wave.colors[modulo(strand, wave.colors.length)];
		if (wave.side > 0) {
			const end = Math.min(place - gap / 2, to);
			if (end > from) pieces.push({ from, to: end, color });
			from = Math.max(from, place + gap / 2);
		} else {
			const end = Math.max(place + gap / 2, from);
			if (end < to) pieces.push({ from: end, to, color });
			to = Math.min(to, place - gap / 2);
		}
	}
	return pieces;
}

// Whether the warp is on top. That depends on which strand was the last to slide through.
function isWarpOver(waves: Wave[], row: number, column: number, now: number) {
	let latest = -Infinity;
	let structure = "";
	for (const wave of waves) {
		const time =
			wave.direction === "weft" ? passingTime(wave, row, column * pitch) : passingTime(wave, column, row * pitch);
		if (time > now || time < latest) continue;
		latest = time;
		structure = wave.structure;
	}
	return structures[structure](row, column);
}

function draw({ waves, turn }: Weave, now: number, view: Box) {
	const colors = palette(hue);
	background.fillColor = new paper.Color(colors.darkest);
	const context = surface.begin(view);
	context.save();
	context.translate(view.x + view.width / 2, view.y + view.height / 2);
	const angle = (valueAt(turn, now) * Math.PI) / 180;
	context.rotate(angle);

	// The cloth has to fill the screen however it's turned.
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const reachX = (view.width * Math.abs(cos) + view.height * Math.abs(sin)) / 2 + pitch;
	const reachY = (view.width * Math.abs(sin) + view.height * Math.abs(cos)) / 2 + pitch;
	const [columns, rows] = [Math.floor(reachX / pitch), Math.floor(reachY / pitch)];
	const isVisible = (x: number, y: number) =>
		Math.abs(x * cos - y * sin) < view.width / 2 + pitch && Math.abs(x * sin + y * cos) < view.height / 2 + pitch;

	const rowPieces: Piece[][] = [];
	const columnPieces: Piece[][] = [];
	const only = (direction: Direction) => waves.filter((wave) => wave.direction === direction);
	const [wefts, warps] = [only("weft"), only("warp")];
	for (let row = -rows; row <= rows; row++) rowPieces.push(piecesOf(wefts, row, reachX, now));
	for (let column = -columns; column <= columns; column++) columnPieces.push(piecesOf(warps, column, reachY, now));

	// Every rectangle by its colour: where it starts and its size, first across and then down.
	type Layer = Record<Shade, number[][][]>;
	const newLayer = (): Layer => ({ darker: [], base: [], lighter: [], lightest: [], accent: [] });
	const [strands, shadows, tops] = [newLayer(), newLayer(), newLayer()];
	const fill = (layer: Layer, fills: Record<Shade, string>) => {
		for (const shade of Object.keys(layer) as Shade[]) {
			context.fillStyle = fills[shade];
			for (const [[x, width], [y, height]] of layer[shade]) context.fillRect(x, y, width, height);
		}
	};

	rowPieces.forEach((pieces, i) => {
		const y = (i - rows) * pitch - width / 2;
		for (const { from, to, color } of pieces)
			strands[color].push([
				[from, to - from],
				[y, width],
			]);
	});
	columnPieces.forEach((pieces, i) => {
		const x = (i - columns) * pitch - width / 2;
		for (const { from, to, color } of pieces)
			strands[color].push([
				[x, width],
				[from, to - from],
			]);
	});

	// Where strands cross, the upper one is drawn again on top of the lower one.
	const side = width / 2;
	const pieceNear = (pieces: Piece[], place: number) =>
		pieces.find(({ from, to }) => to > place - side - shadow && from < place + side + shadow);
	for (let row = -rows; row <= rows; row++) {
		for (let column = -columns; column <= columns; column++) {
			const [x, y] = [column * pitch, row * pitch];
			if (!isVisible(x, y)) continue;
			const weft = pieceNear(rowPieces[row + rows], x);
			const warp = pieceNear(columnPieces[column + columns], y);
			if (!weft || !warp) continue;
			// Only as far as both strands go, as one of them can end here.
			const cut = (piece: Piece, place: number, reach: number) => {
				const from = Math.max(piece.from, place - reach);
				return [from, Math.max(Math.min(piece.to, place + reach) - from, 0)];
			};
			if (isWarpOver(waves, row, column, now)) {
				shadows[weft.color].push([cut(weft, x, side + shadow), cut(warp, y, side)]);
				tops[warp.color].push([[x - side, width], cut(warp, y, side + seam)]);
			} else {
				shadows[warp.color].push([cut(weft, x, side), cut(warp, y, side + shadow)]);
				tops[weft.color].push([cut(weft, x, side + seam), [y - side, width]]);
			}
		}
	}

	fill(strands, colors);
	fill(shadows, {
		lightest: colors.lighter,
		lighter: colors.base,
		base: colors.darker,
		darker: colors.darkest,
		accent: colors.accentDarker,
	});
	fill(tops, colors);
	context.restore();
}

// --- Choosing ---

// From the middle to the corner of the largest screen.
const furthest = () =>
	Math.max(...layout.screens.map(({ width, height }) => Math.hypot(width, height) / 2)) + pitch + gap / 2;

function randomWave(direction: Direction, last?: Wave, other?: Wave): Wave {
	const names = Object.keys(structures).filter((name) => name !== (other ?? last)?.structure);
	// Strands of one and the same colour in both directions would make a dull cloth.
	const isDull = (colors: Shade[]) => colors.length === 1 && other?.colors.join() === colors.join();
	const isNew = (colors: Shade[]) => last?.colors.join() !== colors.join();
	return {
		direction,
		structure: pick(names),
		colors: pick(colorings.filter((colors) => !isDull(colors) && isNew(colors))),
		start: 0,
		order: pick(["outwards", "outwards", "forwards", "backwards"] as const),
		delay: random(delays.min, delays.max),
		side: pick([1, -1] as const),
	};
}

// The first and last time that a wave does something on the largest screen.
function timesOf(wave: Wave) {
	const reach = furthest();
	const strands = Math.ceil(reach / pitch);
	const slide = (reach / speed) * 1000;
	const first = Math.min(lateness(wave, -strands), lateness(wave, 0), lateness(wave, strands)) - slide;
	const last = Math.max(lateness(wave, -strands), lateness(wave, strands)) + slide;
	return { first: wave.start + first, last: wave.start + last };
}

// Plans the next wave. It never catches up with an earlier one in the same direction.
function nextWave(waves: Wave[], now: number): Wave {
	const previous = waves[waves.length - 1];
	const direction = previous.direction === "weft" ? "warp" : "weft";
	const last = waves.filter((wave) => wave.direction === direction).pop()!;
	const wave = randomWave(direction, last, previous);
	const strands = Math.ceil(furthest() / pitch);
	const apart = wave.side === last.side ? distanceBetween : 2 * furthest(); // when they'd meet, one after the other
	let start = now + random(notice.min, notice.max) - timesOf(wave).first;
	for (const strand of [-strands, 0, strands])
		start = Math.max(start, last.start + lateness(last, strand) - lateness(wave, strand) + (apart / speed) * 1000);
	return { ...wave, start };
}

// Drops waves that have been replaced everywhere.
const dropOld = (waves: Wave[], now: number) =>
	waves.filter(
		(wave, i) =>
			!waves.some((later, j) => j > i && later.direction === wave.direction && timesOf(later).last < now),
	);

function nextTurn(from: number, now: number): Move {
	let to;
	do to = random(-maxTurn, maxTurn);
	while (Math.abs(to - from) < 20);
	return { from, to, start: now + notice.min, duration: random(turning.min, turning.max) };
}

export const weave: Pattern<Weave> = {
	name: "weave",
	items: surface.items,

	next(current, now) {
		if (!current) {
			// Starts with a cloth that's already there, and a wave that starts right away.
			const weft = { ...randomWave("weft"), start: now - 600_000 };
			const warp = { ...randomWave("warp", undefined, weft), start: now - 500_000 };
			const waves = [weft, warp];
			return { pattern: "weave", waves: [...waves, nextWave(waves, now)], turn: nextTurn(0, now) };
		}
		const { waves, turn } = current;
		if (now >= turn.start + turn.duration) return { ...current, turn: nextTurn(turn.to, now) };
		// The next one once the last one is halfway.
		if (now < waves[waves.length - 1].start) return null;
		return { ...current, waves: [...dropOld(waves, now), nextWave(waves, now)] };
	},

	draw,
};
