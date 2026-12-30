// A symmetric labyrinth that grows from in or near the middle, with two arms at a time, until enough
// of the smallest group of screens is filled. It starts with a few lines that are already there.
// Some branches are a bit darker or lighter, and some arms end in a leaf, in the accent colour or the lightest one.
// Nothing ever joins a leaf, or the tile it hangs on.
// Then it starts again with other random settings, so every run has its own shape.
// Every group of screens shows the same maze around its own middle. Larger ones show more.
import paper from "paper";
import { palette, random } from "../../color";
import { background, groups, hue, mazeSize, type Box, type Group, type Pattern } from "../canvas";

// Position in the grid, in tiles from the centre tile. Y goes down.
type Place = { x: number; y: number };
type Tile = Place & {
	parent: number; // index of the tile it grew out of. The first tile is its own parent
	leaf?: LeafColor; // if the path ends here for good, in this colour
};
type LeafColor = "accent" | "lightest";
type Shade = "darker" | "base" | "lighter";
// Tiles that each grow out of the one before, corners included. They're all chosen at once, so they can grow in one
// movement without stopping in between.
type Stretch = {
	first: number; // index of its first tile
	length: number; // in tiles
	start: number; // when it starts to grow, in server time (ms)
	shade: Shade;
};
// Random for every run, and the same during all of it.
type Settings = {
	sizeVariation: number; // times the size from the menu, so runs differ a little
	tileDuration: number; // how long a moving path takes for each tile (ms). Stays the same when the size changes
	symmetry: keyof typeof symmetries;
	straightChance: number; // how often a path goes straight on. Otherwise it turns
	leftChance: number; // how often a turn is to the left. Away from 0.5 it curls up more
	branchLength: number; // how long a stretch is on average, in tiles. Each one gets its own length around this
	tipChance: number; // how often a tip grows on after a stretch. Otherwise a new branch starts
	growFrom: (typeof growFromModes)[number]; // which arm new stretches grow out of. Only arms with room count
	growFromChance: number; // how often a stretch follows that. Otherwise it grows out of any arm
	touchChance: number; // how often a stretch may run into another part of the path, which closes a loop
	darkerChance: number; // how often a new branch is darker than the rest
	lighterChance: number; // and how often lighter
	leafChance: number; // how often a stretch ends in a leaf
	accentChance: number; // how often a leaf has the accent colour. Otherwise it's the lightest one
	fillLimit: number; // how much of the smallest group is filled when the run ends, from 0 to 1
};
type Maze = {
	pattern: "maze";
	settings: Settings;
	tiles: Tile[]; // in the order they grow, without their mirrored copies. The first two are there from the start
	stretches: Stretch[]; // together these are all of the tiles
};

// How long a moving path takes for each tile (ms), at these tile sizes (CSS pixels). In between for other sizes.
const tileDuration = { min: 350, max: 1000 };
const tileDurationSizes = { min: 20, max: 60 };
const maxEase = 700; // how long a stretch takes to get up to speed, and to stop again (ms). Less for very short ones
const pause = { min: 200, max: 600 }; // from an arm stopping to the next one starting (ms)
const armCount = 2; // how many stretches grow at the same time
const retryInterval = 500; // how long to wait if there's no place for another stretch yet (ms)
const restartDelay = 1000; // from the last tile being fully grown to the next run (ms)
const lead = 500; // how long before a stretch grows it's chosen, so every screen has it in time (ms)

// The ranges and chances that the settings of each run are picked from.
const sizeVariationRange = { min: 0.85, max: 1.15 };
const straightRange = { min: 0.3, max: 0.97 }; // high spreads out quickly in long lines, low is dense and twisty
const leftRange = { min: 0.2, max: 0.8 };
const branchLengthRange = { min: 4, max: 20 };
const spikyChance = 0.1; // how often a run gets only very short branches instead
const spikyLengthRange = { min: 1, max: 2 };
const lengthVariation = { min: 0.5, max: 1.5 }; // of each stretch, times the average of the run
const tipRange = { min: 0.2, max: 0.8 };
const growFromModes = ["anywhere", "newest", "oldest"] as const;
const growFromChanceRange = { min: 0.5, max: 1 };
const touchRange = { min: 0, max: 1 };
const shadeRange = { min: 0.025, max: 0.125 }; // for darker and lighter separately, so a run can have more of one
const leafRange = { min: 0.15, max: 0.25 };
const accentRange = { min: 0.05, max: 0.95 };
// Because of the gaps, a group with no room left is only about 45% to 70% filled. The run ends then at the latest.
const fillRange = { min: 0.25, max: 0.5 };
const fourfoldFillRange = { min: 0.45, max: 0.5 }; // with four copies it fills up faster, so this makes those runs longer
const centerChance = 0.5; // how often a run starts in the middle. Otherwise somewhere near it
const startDistance = 5; // how far from the middle that can be, in tiles across and down
// What's already there when a run starts.
const startLines = { min: 1, max: 2 };
const minStartTiles = 6; // without the copies. Runs with very short lines get more of them
const maxStartFill = 0.4; // how much of what the run will fill that can be, from 0 to 1

// Every copy of a tile, including itself.
const symmetries = {
	horizontal: ({ x, y }: Place) => [
		{ x, y },
		{ x: -x, y },
	],
	vertical: ({ x, y }: Place) => [
		{ x, y },
		{ x, y: -y },
	],
	horizontalAndVertical: ({ x, y }: Place) => [
		{ x, y },
		{ x: -x, y },
		{ x, y: -y },
		{ x: -x, y: -y },
	],
	halfTurn: ({ x, y }: Place) => [
		{ x, y },
		{ x: -x, y: -y },
	],
	quarterTurn: ({ x, y }: Place) => [
		{ x, y },
		{ x: -y, y: x },
		{ x: -x, y: -y },
		{ x: y, y: -x },
	],
};
const symmetryNames = Object.keys(symmetries) as Settings["symmetry"][];

const mazeGroup = new paper.Group();

const randomIn = ({ min, max }: { min: number; max: number }) => random(min, max);
const pickRandom = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const keyOf = ({ x, y }: Place) => `${x},${y}`;
const add = (a: Place, b: Place): Place => ({ x: a.x + b.x, y: a.y + b.y });
const turnLeft = ({ x, y }: Place): Place => ({ x: y, y: -x });
const turnRight = ({ x, y }: Place): Place => ({ x: -y, y: x });

const allDirections: Place[] = [
	{ x: 1, y: 0 },
	{ x: -1, y: 0 },
	{ x: 0, y: 1 },
	{ x: 0, y: -1 },
];

// In CSS pixels. Both the path and the gaps are this wide. Follows the slider during a run, which zooms in or out.
const tileSizeOf = ({ sizeVariation }: Settings) => mazeSize * sizeVariation;

// If any part of a tile is in this box.
const touches = ({ x, y }: Place, box: Box, tileSize: number) =>
	(x + 0.5) * tileSize > box.x &&
	(x - 0.5) * tileSize < box.x + box.width &&
	(y + 0.5) * tileSize > box.y &&
	(y - 0.5) * tileSize < box.y + box.height;

// If any part of a tile is visible on a screen of this group.
const fitsOn = (place: Place, { screens }: Group, tileSize: number) =>
	screens.some((screen) => touches(place, screen, tileSize));

const areaOf = ({ screens }: Group) => screens.reduce((sum, { width, height }) => sum + width * height, 0);
const smallestGroup = () => groups.reduce((a, b) => (areaOf(b) < areaOf(a) ? b : a));

const isNear = (a: Place, b: Place) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

// The first tile and the one next to it, which together with their copies are at least three squares.
function startPlaces(symmetry: Settings["symmetry"], tileSize: number) {
	const copiesOf = symmetries[symmetry];
	const pairsFrom = (first: Place) => allDirections.map((direction) => [first, add(first, direction)]);
	// Right in the middle the copies of the first tile overlap. Along the mirror line those of the second would too.
	const centered = pairsFrom({ x: 0, y: 0 }).filter(([, second]) => new Set(copiesOf(second).map(keyOf)).size > 1);
	if (Math.random() < centerChance) return pickRandom(centered);

	const steps = Array.from({ length: 2 * startDistance + 1 }, (_, i) => i - startDistance);
	const nearby = steps
		.flatMap((x) => steps.flatMap((y) => pairsFrom({ x, y })))
		.filter((pair) => {
			// Copies need a gap between them, like the rest of the path.
			const others = pair.flatMap((place) => copiesOf(place).slice(1));
			if (pair.some((place) => others.some((other) => isNear(place, other)))) return false;
			return pair.every((place) => copiesOf(place).some((copy) => fitsOn(copy, smallestGroup(), tileSize)));
		});
	return pickRandom(nearby.length ? nearby : centered); // a tiny screen may have no room for the others
}

function newRun(now: number): Maze {
	const symmetry = pickRandom(symmetryNames);
	const sizeVariation = randomIn(sizeVariationRange);
	const tileSize = mazeSize * sizeVariation;
	const lengthRange = Math.random() < spikyChance ? spikyLengthRange : branchLengthRange;
	const isFourfold = symmetry === "horizontalAndVertical" || symmetry === "quarterTurn";
	const settings: Settings = {
		sizeVariation,
		tileDuration: durationAt(tileSize),
		symmetry,
		straightChance: randomIn(straightRange),
		leftChance: randomIn(leftRange),
		branchLength: randomIn(lengthRange),
		tipChance: randomIn(tipRange),
		growFrom: pickRandom([...growFromModes]),
		growFromChance: randomIn(growFromChanceRange),
		touchChance: randomIn(touchRange),
		darkerChance: randomIn(shadeRange),
		lighterChance: randomIn(shadeRange),
		leafChance: randomIn(leafRange),
		accentChance: randomIn(accentRange),
		fillLimit: randomIn(isFourfold ? fourfoldFillRange : fillRange),
	};
	const tiles = startPlaces(symmetry, tileSize).map((place) => ({ ...place, parent: 0 }));
	const { length } = tiles;
	const start = now - growDuration(length, settings); // so they appear fully grown
	let maze: Maze = { pattern: "maze", settings, tiles, stretches: [{ first: 0, length, start, shade: "base" }] };
	const lines = Math.random() < 0.5 ? startLines.min : startLines.max;
	for (let i = 0; i < lines || maze.tiles.length < minStartTiles; i++) {
		const next = addStretch(maze, now + lead, settings.fillLimit * maxStartFill);
		if (!next) break;
		const line = next.stretches.at(-1)!;
		line.start = now - growDuration(line.length, settings); // fully grown too
		maze = next;
	}
	return maze;
}

// How much of the smallest group the path covers, from 0 to 1. Tiles that are partly visible count too.
function filledPart({ settings, tiles }: Maze) {
	const { symmetry } = settings;
	const tileSize = tileSizeOf(settings);
	const group = smallestGroup();
	const visible = tiles.flatMap(symmetries[symmetry]).filter((place) => fitsOn(place, group, tileSize));
	return new Set(visible.map(keyOf)).size / countPlaces(group, tileSize);
}

// How many tiles have room on the screens of a group.
function countPlaces(group: Group, tileSize: number) {
	const columns = Math.ceil(group.bounds.width / 2 / tileSize + 0.5) - 1; // to either side of the middle
	const rows = Math.ceil(group.bounds.height / 2 / tileSize + 0.5) - 1;
	let count = 0;
	for (let x = -columns; x <= columns; x++) {
		for (let y = -rows; y <= rows; y++) if (fitsOn({ x, y }, group, tileSize)) count++;
	}
	return count;
}

// When a stretch stops.
const endOf = ({ start, length }: Stretch, settings: Settings) => start + growDuration(length, settings);

// Where the path can grow next, or null if this much of the smallest group is filled.
// A new stretch starts at the given time, from a tile that has arrived by then. It's null if there's no such place.
// Without a time it continues the newest stretch, so then it's null if that one is stuck.
function nextTile(maze: Maze, fillLimit: number, canTouch: boolean, start?: number): Tile | null {
	const { settings, tiles, stretches } = maze;
	if (filledPart(maze) >= fillLimit) return null;
	const tileSize = tileSizeOf(settings);
	const { symmetry, straightChance, leftChance, tipChance } = settings;
	const copiesOf = symmetries[symmetry];
	const filled = new Set(tiles.flatMap(copiesOf).map(keyOf));
	const isFilled = (place: Place) => filled.has(keyOf(place));
	// Leaves and the tiles they hang on, which nothing may join.
	const closedTiles = tiles.filter(({ leaf }) => leaf).flatMap((tile) => [tile, tiles[tile.parent]]);
	const closed = new Set(closedTiles.flatMap(copiesOf).map(keyOf));
	const isClosed = (place: Place) => closed.has(keyOf(place));

	const isOn = (place: Place, group: Group) => copiesOf(place).some((copy) => fitsOn(copy, group, tileSize));
	// Also in the space between the screens of a group, or the path couldn't get from one to the next.
	const isInAnyGroup = (place: Place) =>
		copiesOf(place).some((copy) => groups.some(({ bounds }) => touches(copy, bounds, tileSize)));

	// Keeps a gap of one tile to the rest of the path, also diagonally. Only the tiles behind it may be filled.
	// The copies don't need checking against the path, as everything around them is the same. But around the middle
	// they can be next to each other.
	function isFree(place: Place, direction: Place, mayTouch: boolean) {
		if (isFilled(place) || !isInAnyGroup(place)) return false;
		const copies = new Set(copiesOf(place).map(keyOf));
		const isTaken = (other: Place) => isFilled(other) || copies.has(keyOf(other));
		const left = turnLeft(direction);
		const right = turnRight(direction);
		if (isTaken(add(place, left)) || isTaken(add(place, right))) return false;
		const ahead = add(place, direction);
		if (isFilled(ahead)) return mayTouch && !isClosed(ahead);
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
	const indexes = tiles.map((_, index) => index).filter((index) => !isClosed(tiles[index]));
	const inner = indexes.filter((index) => parents.has(index));
	// A tip that ran into the path has ended there, so it never grows on.
	const tips = indexes.filter(
		(index) => !parents.has(index) && (index === 0 || !isFilled(add(tiles[index], directionOf(tiles[index])))),
	);

	// If the path can still get to an empty tile on a screen of the group, however long the way there is.
	function canReach(group: Group) {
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
			if (isOn(place, group)) return true;
			spreadFrom(place, canTouch);
		}
		return false;
	}

	if (!canReach(smallestGroup())) return null;
	if (start === undefined) {
		const newest = tiles.length - 1;
		return tips.includes(newest) ? growFrom(newest, canTouch) : null;
	}

	// The other arm is still growing, so some of its tiles aren't there yet.
	const arrived = new Set<number>();
	for (const stretch of stretches) {
		const isEnding = endOf(stretch, settings) <= start;
		const count = isEnding ? stretch.length : Math.floor(grownLength(stretch, settings, start));
		for (let i = 0; i < count; i++) arrived.add(stretch.first + i);
	}
	const arrivedTips = tips.filter((index) => arrived.has(index));
	const ended = stretches.filter((stretch) => endOf(stretch, settings) <= start);
	const latest = ended.reduce((a, b) => (endOf(b, settings) >= endOf(a, settings) ? b : a));
	const stopped = latest.first + latest.length - 1; // the tip that stopped last
	const growStopped = () => (arrivedTips.includes(stopped) ? growFrom(stopped, canTouch) : null);

	const from = Math.random() < settings.growFromChance ? settings.growFrom : "anywhere";
	// Growing from the newest arms, the one that just stopped can go on too. Otherwise that's only the last resort.
	const usableTips = from === "newest" ? arrivedTips : arrivedTips.filter((index) => index !== stopped);
	const arrivedInner = inner.filter((index) => arrived.has(index));
	const placesFrom = (indexes: number[], mayTouch: boolean) =>
		indexes.map((index) => growFrom(index, mayTouch)).filter((place) => place !== null);
	const tipPlaces = placesFrom(usableTips, canTouch);
	// A new branch never touches anything straight away, or all gaps would slowly fill up.
	const branchPlaces = placesFrom(arrivedInner, false);

	// Stretches are in the order they started, so their index is their age.
	const armOf = ({ parent }: Tile) => stretches.findIndex(({ first, length }) => parent < first + length);
	const arms = [...new Set([...tipPlaces, ...branchPlaces].map(armOf))].sort((a, b) => a - b);
	const chosenArms = from === "newest" ? arms.slice(-1) : from === "oldest" ? arms.slice(0, 1) : arms;
	const pickFrom = (places: Tile[]) =>
		pickRandom(places.filter((place) => chosenArms.includes(armOf(place)))) ?? null;
	const growTip = () => pickFrom(tipPlaces);
	const growBranch = () => pickFrom(branchPlaces);

	const place = Math.random() < tipChance ? (growTip() ?? growBranch()) : (growBranch() ?? growTip());
	return place ?? growStopped();
}

// Adds the next stretch, or returns null if the maze is finished or there's no place for one yet. It gets a random
// length, but ends earlier if it gets stuck or this much of the smallest group is filled.
function addStretch(maze: Maze, start: number, fillLimit: number): Maze | null {
	const first = maze.tiles.length;
	const tiles = [...maze.tiles];
	const variation = randomIn(lengthVariation);
	const hasLeaf = Math.random() < maze.settings.leafChance;
	const maxLength = Math.max(1, Math.round(maze.settings.branchLength * variation));
	// With a leaf it can't run into the path, or the leaf would close a loop.
	const canTouch = !hasLeaf && Math.random() < maze.settings.touchChance;
	let tile = nextTile(maze, fillLimit, canTouch, start);
	while (tile) {
		tiles.push(tile);
		tile = tiles.length - first < maxLength ? nextTile({ ...maze, tiles }, fillLimit, canTouch) : null;
	}
	const length = tiles.length - first;
	if (!length) return null;
	// The tile it hangs on has to be new too, so nothing else has joined that one yet.
	if (hasLeaf && length > 1) tiles.at(-1)!.leaf = Math.random() < maze.settings.accentChance ? "accent" : "lightest";
	const shade = shadeFrom(maze, tiles[first].parent);
	return { ...maze, tiles, stretches: [...maze.stretches, { first, length, start, shade }] };
}

// The shade of a stretch that grows out of this tile. A tip that grows on keeps its shade, a new branch gets its own.
function shadeFrom({ settings, tiles, stretches }: Maze, parent: number): Shade {
	const isTip = !tiles.some((tile, index) => index > 0 && tile.parent === parent);
	if (isTip) return stretches.find(({ first, length }) => parent < first + length)!.shade;
	const pick = Math.random();
	if (pick < settings.darkerChance) return "darker";
	return pick < settings.darkerChance + settings.lighterChance ? "lighter" : "base";
}

function durationAt(tileSize: number) {
	const { min, max } = tileDurationSizes;
	const scale = (tileSize - min) / (max - min);
	return tileDuration.min + (tileDuration.max - tileDuration.min) * scale;
}

// Short stretches have no time for the whole ease. They speed up until halfway and then slow down.
const easeDuration = (length: number, settings: Settings) => Math.min(maxEase, length * settings.tileDuration);

// For a whole stretch. Speeding up and slowing down each cover half the distance of full speed, so that adds one
// ease in total.
const growDuration = (length: number, settings: Settings) =>
	length * settings.tileDuration + easeDuration(length, settings);

// How far a stretch has grown, in tiles. It starts and stops gently, with the same constant speed in between
// however long it is.
function grownLength({ start, length }: Stretch, settings: Settings, now: number) {
	const duration = growDuration(length, settings);
	const ease = easeDuration(length, settings);
	const perTile = settings.tileDuration;
	const elapsed = Math.min(Math.max(now - start, 0), duration);
	const left = duration - elapsed;
	if (elapsed < ease) return elapsed ** 2 / (2 * ease) / perTile;
	if (left < ease) return length - left ** 2 / (2 * ease) / perTile;
	return (elapsed - ease / 2) / perTile;
}

let failedAt = 0; // when there was last no place for another stretch

export const maze: Pattern<Maze> = {
	name: "maze",
	items: mazeGroup,
	grouped: true,

	next(current, now) {
		if (!current) return newRun(now);
		const { settings, stretches } = current;
		// When an arm stops, the next one starts after a short pause. The other arm keeps moving in the meantime.
		const growing = stretches.filter((stretch) => now < endOf(stretch, settings) + pause.min - lead).length;
		if (growing >= armCount) return null;
		if (Math.abs(now - failedAt) >= retryInterval) {
			// All tiles of a stretch are chosen at once, so the first arm leaves half of the room for the other one.
			const { fillLimit } = settings;
			const limit = growing ? fillLimit : (filledPart(current) + fillLimit) / 2;
			const start = now + lead + random(0, pause.max - pause.min);
			const next = addStretch(current, start, limit);
			if (next) return next;
			failedAt = now;
		}
		const end = Math.max(...stretches.map((stretch) => endOf(stretch, settings)));
		if (now < end + restartDelay) return null;
		// const percent = (part: number) => `${Math.round(part * 100)}%`;
		// console.log(`maze: ${percent(filledPart(current))} filled, limit ${percent(current.settings.fillLimit)}`, current.settings);
		return newRun(now);
	},

	draw({ settings, tiles, stretches }, now, view) {
		const colors = palette(hue);
		background.fillColor = new paper.Color(colors.darkest);

		const { symmetry } = settings;
		const tileSize = tileSizeOf(settings);
		const copiesOf = symmetries[symmetry];
		const squares: paper.Path[] = [];
		const size = tileSize + 1; // a pixel larger, so there are no thin lines between them
		for (const stretch of stretches) {
			const grown = grownLength(stretch, settings, now);
			const color = new paper.Color(colors[stretch.shade]);
			// Each square slides out of the one before it, once that has arrived.
			for (let i = 0; i < stretch.length && i < grown; i++) {
				const progress = Math.min(grown - i, 1);
				const tile = tiles[stretch.first + i];
				const parentCopies = copiesOf(tiles[tile.parent]);
				copiesOf(tile).forEach((copy, j) => {
					const from = parentCopies[j];
					const x = (from.x + (copy.x - from.x) * progress) * tileSize;
					const y = (from.y + (copy.y - from.y) * progress) * tileSize;
					if (isVisible(x, y, size, view)) {
						const square = new paper.Path.Rectangle(
							new paper.Rectangle(x - size / 2, y - size / 2, size, size),
						);
						square.fillColor = tile.leaf ? new paper.Color(colors[tile.leaf]) : color;
						squares.push(square);
					}
				});
			}
		}
		mazeGroup.removeChildren();
		// The newest are at the bottom, so every square slides out from under the one before it.
		mazeGroup.addChildren(squares.reverse());
	},
};

// If a square around this point is at least partly on this screen.
const isVisible = (x: number, y: number, size: number, view: Box) =>
	Math.abs(x - view.x - view.width / 2) < (view.width + size) / 2 &&
	Math.abs(y - view.y - view.height / 2) < (view.height + size) / 2;
