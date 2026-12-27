// A symmetric labyrinth that grows from in or near the middle, one square tile at a time, until enough
// of the smallest screen is filled.
// Then it starts again with other random settings, so every run has its own shape.
// Every screen shows the same maze around its own middle, instead of a part of the big picture. Larger ones show more.
import paper from "paper";
import { lighterAndDarker, random } from "../../color";
import { background, hue, layout, type Box, type Pattern } from "../canvas";

// Position in the grid, in tiles from the centre tile. Y goes down.
type Place = { x: number; y: number };
type Tile = Place & {
	parent: number; // index of the tile it grew out of. The first tile is its own parent
	start: number; // when it starts to grow, in server time (ms)
};
// Random for every run, and the same during all of it.
type Settings = {
	tileSize: number; // CSS pixels. Both the path and the gaps are this wide
	symmetry: keyof typeof symmetries;
	straightChance: number; // how often a path goes straight on. Otherwise it turns
	leftChance: number; // how often a turn is to the left. Away from 0.5 it curls up more
	tipChance: number; // how often a tip grows. Otherwise a new branch starts anywhere on the path
	canTouch: boolean; // if a tip can run into another part of the path, which closes a loop
	fillLimit: number; // how much of the smallest screen is filled when the run ends, from 0 to 1
};
type Maze = {
	pattern: "maze";
	settings: Settings;
	tiles: Tile[]; // in the order they grow, without their mirrored copies. The first two are there from the start
};

// For the smallest and the largest tiles. Sizes in between get something in between.
const growDuration = { min: 700, max: 1000 }; // for a tile to move out of the one before it (ms)
// Between the starts of two tiles (ms). Shorter than growDuration makes them overlap, so the path never stops moving.
const stepInterval = { min: 350, max: 1000 };
const restartDelay = 1000; // from the last tile being fully grown to the next run (ms)
const lead = 500; // how long before a tile grows it's chosen, so every screen has it in time (ms)

// The ranges and chances that the settings of each run are picked from.
const tileSizeRange = { min: 20, max: 60 };
const straightRange = { min: 0.3, max: 0.97 }; // high spreads out quickly in long lines, low is dense and twisty
const leftRange = { min: 0.2, max: 0.8 };
const tipRange = { min: 0.2, max: 0.8 };
const touchChance = 0.5;
// Because of the gaps, a screen with no room left is only about 45% to 70% filled. The run ends then at the latest.
const fillRange = { min: 0.25, max: 0.5 };
const centerChance = 0.5; // how often a run starts in the middle. Otherwise somewhere near it
const startDistance = 5; // how far from the middle that can be, in tiles across and down

// Every copy of a tile, including itself.
const symmetries = {
	horizontal: ({ x, y }: Place) => [{ x, y }, { x: -x, y }],
	vertical: ({ x, y }: Place) => [{ x, y }, { x, y: -y }],
	halfTurn: ({ x, y }: Place) => [{ x, y }, { x: -x, y: -y }],
	quarterTurn: ({ x, y }: Place) => [{ x, y }, { x: -y, y: x }, { x: -x, y: -y }, { x: y, y: -x }],
};
const symmetryNames = Object.keys(symmetries) as Settings["symmetry"][];

const mazeGroup = new paper.Group();

const pickRandom = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const keyOf = ({ x, y }: Place) => `${x},${y}`;
const add = (a: Place, b: Place): Place => ({ x: a.x + b.x, y: a.y + b.y });
const turnLeft = ({ x, y }: Place): Place => ({ x: y, y: -x });
const turnRight = ({ x, y }: Place): Place => ({ x: -y, y: x });

const allDirections: Place[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];

type Size = { width: number; height: number };

// If any part of a tile is visible on a screen of this size, with the maze in its middle.
const fitsOn = ({ x, y }: Place, { width, height }: Size, tileSize: number) =>
	(Math.abs(x) - 0.5) * tileSize < width / 2 && (Math.abs(y) - 0.5) * tileSize < height / 2;

const smallestScreen = (): Size =>
	layout.screens.reduce((a, b) => (b.width * b.height < a.width * a.height ? b : a));

const isNear = (a: Place, b: Place) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

// The first tile and the one next to it, which together with their copies are at least three squares.
function startPlaces(symmetry: Settings["symmetry"], tileSize: number) {
	const copiesOf = symmetries[symmetry];
	const pairsFrom = (first: Place) => allDirections.map((direction) => [first, add(first, direction)]);
	// Right in the middle the copies of the first tile overlap. Along the mirror line those of the second would too.
	const centered = pairsFrom({ x: 0, y: 0 }).filter(([, second]) => new Set(copiesOf(second).map(keyOf)).size > 1);
	if (Math.random() < centerChance) return pickRandom(centered);

	const steps = Array.from({ length: 2 * startDistance + 1 }, (_, i) => i - startDistance);
	const nearby = steps.flatMap((x) => steps.flatMap((y) => pairsFrom({ x, y }))).filter((pair) => {
		// Copies need a gap between them, like the rest of the path.
		const others = pair.flatMap((place) => copiesOf(place).slice(1));
		if (pair.some((place) => others.some((other) => isNear(place, other)))) return false;
		return pair.every((place) => copiesOf(place).some((copy) => fitsOn(copy, smallestScreen(), tileSize)));
	});
	return pickRandom(nearby.length ? nearby : centered); // a tiny screen may have no room for the others
}

function newRun(now: number): Maze {
	const symmetry = pickRandom(symmetryNames);
	const tileSize = random(tileSizeRange.min, tileSizeRange.max);
	const start = now - growDuration.max; // so they appear fully grown
	return {
		pattern: "maze",
		settings: {
			tileSize,
			symmetry,
			straightChance: random(straightRange.min, straightRange.max),
			leftChance: random(leftRange.min, leftRange.max),
			tipChance: random(tipRange.min, tipRange.max),
			canTouch: Math.random() < touchChance,
			fillLimit: random(fillRange.min, fillRange.max),
		},
		tiles: startPlaces(symmetry, tileSize).map((place) => ({ ...place, parent: 0, start })),
	};
}

// How much of the smallest screen the path covers, from 0 to 1. Tiles that are partly visible count too.
function filledPart({ settings, tiles }: Maze) {
	const { tileSize, symmetry } = settings;
	const screen = smallestScreen();
	const countAlong = (length: number) => 2 * Math.ceil(length / 2 / tileSize + 0.5) - 1;
	const visible = tiles.flatMap(symmetries[symmetry]).filter((place) => fitsOn(place, screen, tileSize));
	return new Set(visible.map(keyOf)).size / (countAlong(screen.width) * countAlong(screen.height));
}

// Where the path can grow next, or null if the smallest screen is full.
function nextPlace({ settings, tiles }: Maze): (Place & { parent: number }) | null {
	const { tileSize, symmetry, straightChance, leftChance, tipChance, canTouch } = settings;
	const copiesOf = symmetries[symmetry];
	const filled = new Set(tiles.flatMap(copiesOf).map(keyOf));
	const isFilled = (place: Place) => filled.has(keyOf(place));

	const isOn = (place: Place, screen: Size) => copiesOf(place).some((copy) => fitsOn(copy, screen, tileSize));
	const isOnAnyScreen = (place: Place) => layout.screens.some((screen) => isOn(place, screen));

	// Keeps a gap of one tile to the rest of the path, also diagonally. Only the tiles behind it may be filled.
	// The copies don't need checking against the path, as everything around them is the same. But around the middle
	// they can be next to each other.
	function isFree(place: Place, direction: Place, mayTouch: boolean) {
		if (isFilled(place) || !isOnAnyScreen(place)) return false;
		const copies = new Set(copiesOf(place).map(keyOf));
		const isTaken = (other: Place) => isFilled(other) || copies.has(keyOf(other));
		const left = turnLeft(direction);
		const right = turnRight(direction);
		if (isTaken(add(place, left)) || isTaken(add(place, right))) return false;
		const ahead = add(place, direction);
		if (isFilled(ahead)) return mayTouch;
		return !isTaken(add(ahead, left)) && !isTaken(add(ahead, right));
	}

	const directionOf = ({ x, y, parent }: Tile): Place => ({ x: x - tiles[parent].x, y: y - tiles[parent].y });

	// Picks a direction out of those that are free, or null if there are none.
	function growFrom(index: number, mayTouch: boolean) {
		const tile = tiles[index];
		const forward = directionOf(tile);
		const options =
			index === 0 // the first tile has no direction
				? allDirections.map((direction) => ({ direction, weight: 1 }))
				: [
						{ direction: forward, weight: straightChance },
						{ direction: turnLeft(forward), weight: (1 - straightChance) * leftChance },
						{ direction: turnRight(forward), weight: (1 - straightChance) * (1 - leftChance) },
					];
		const free = options.filter(({ direction }) => isFree(add(tile, direction), direction, mayTouch));
		if (!free.length) return null;
		let pick = Math.random() * free.reduce((sum, { weight }) => sum + weight, 0);
		const { direction } = free.find(({ weight }) => (pick -= weight) < 0) ?? free[0];
		return { ...add(tile, direction), parent: index };
	}

	const parents = new Set(tiles.slice(1).map(({ parent }) => parent));
	const indexes = tiles.map((_, index) => index);
	const inner = indexes.filter((index) => parents.has(index));
	// A tip that ran into the path has ended there, so it never grows on.
	const tips = indexes.filter(
		(index) => !parents.has(index) && (index === 0 || !isFilled(add(tiles[index], directionOf(tiles[index])))),
	);

	// If the path can still get to an empty tile on the screen, however long the way there is.
	function canReach(screen: Size) {
		const queue: Place[] = [];
		const seen = new Set<string>();
		function spreadFrom(place: Place, mayTouch: boolean) {
			for (const direction of allDirections) {
				const next = add(place, direction);
				if (seen.has(keyOf(next)) || !isFree(next, direction, mayTouch)) continue;
				seen.add(keyOf(next));
				queue.push(next);
			}
		}
		for (const index of inner) spreadFrom(tiles[index], false);
		for (const index of tips) spreadFrom(tiles[index], canTouch);
		// The queue gets longer during the loop.
		for (const place of queue) {
			if (isOn(place, screen)) return true;
			spreadFrom(place, canTouch);
		}
		return false;
	}

	// The newest tip that isn't stuck. So after a branch starts, that grows on until it's stuck too.
	function growTip() {
		for (const index of [...tips].reverse()) {
			const place = growFrom(index, canTouch);
			if (place) return place;
		}
		return null;
	}

	// A new branch never touches anything straight away, or all gaps would slowly fill up.
	function growBranch() {
		const places = inner.map((index) => growFrom(index, false));
		return pickRandom(places.filter((place) => place !== null)) ?? null;
	}

	if (!canReach(smallestScreen())) return null;
	return Math.random() < tipChance ? (growTip() ?? growBranch()) : (growBranch() ?? growTip());
}

function timingFor({ tileSize }: Settings) {
	const scale = (tileSize - tileSizeRange.min) / (tileSizeRange.max - tileSizeRange.min);
	const between = ({ min, max }: { min: number; max: number }) => min + (max - min) * scale;
	return { duration: between(growDuration), interval: between(stepInterval) };
}

// Starts and stops gently. Goes from 0 to 1.
const ease = (progress: number) => (1 - Math.cos(Math.min(Math.max(progress, 0), 1) * Math.PI)) / 2;

export const maze: Pattern<Maze> = {
	name: "maze",
	items: mazeGroup,

	next(current, now) {
		if (!current) return newRun(now);
		const last = current.tiles.at(-1)!;
		const { duration, interval } = timingFor(current.settings);
		if (now < last.start + interval - lead) return null;
		const filled = filledPart(current);
		const place = filled < current.settings.fillLimit ? nextPlace(current) : null;
		if (place) return { ...current, tiles: [...current.tiles, { ...place, start: now + lead }] };
		if (now < last.start + duration + restartDelay) return null;
		const percent = (part: number) => `${Math.round(part * 100)}%`;
		console.log(`maze: ${percent(filled)} filled, limit ${percent(current.settings.fillLimit)}`, current.settings);
		return newRun(now);
	},

	draw({ settings, tiles }, now, view) {
		const { lighter, darker } = lighterAndDarker(hue);
		background.fillColor = new paper.Color(lighter);

		const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
		const { tileSize, symmetry } = settings;
		const copiesOf = symmetries[symmetry];
		const squares: paper.Path[] = [];
		const size = tileSize + 1; // a pixel larger, so there are no thin lines between them
		const { duration } = timingFor(settings);
		const drawn: Place[][] = []; // where the copies of each tile are right now
		for (const tile of tiles) {
			const progress = ease((now - tile.start) / duration);
			if (!progress) break; // the ones after it start even later
			// Each square slides out of the one before it, which may still be moving itself.
			const parent = tiles[tile.parent];
			const parentCopies = copiesOf(parent);
			const from = drawn[tile.parent] ?? parentCopies; // the first tile is its own parent
			const places = copiesOf(tile).map((copy, i) => ({
				x: from[i].x + (copy.x - parentCopies[i].x) * progress,
				y: from[i].y + (copy.y - parentCopies[i].y) * progress,
			}));
			drawn.push(places);
			for (const place of places) {
				const x = middle.x + place.x * tileSize;
				const y = middle.y + place.y * tileSize;
				if (isVisible(x, y, size, view)) {
					squares.push(new paper.Path.Rectangle(new paper.Rectangle(x - size / 2, y - size / 2, size, size)));
				}
			}
		}
		mazeGroup.removeChildren();
		mazeGroup.addChildren(squares);
		mazeGroup.fillColor = new paper.Color(darker);
	},
};

// If a square around this point is at least partly on this screen.
const isVisible = (x: number, y: number, size: number, view: Box) =>
	Math.abs(x - view.x - view.width / 2) < (view.width + size) / 2 &&
	Math.abs(y - view.y - view.height / 2) < (view.height + size) / 2;
