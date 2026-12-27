// A second life for the drawing of the wave: a quilt of square patches that all look at the same small part of it,
// each turned or mirrored in its own way. Together that makes a symmetric ornament, like in a kaleidoscope.
// The part they look at slowly slides over the drawing, so shapes keep flowing out of the seams and back into them.
// Now and then patches turn or flip over in a wave, to another symmetry. A new drawing comes in the same way.
// About half of the patches have light and dark swapped. So even an empty drawing makes a quilt, and the screen is
// about as bright with any drawing.
// Every screen shows the same quilt around its own middle. Larger ones show more.
import paper from "paper";
import { palette, random } from "../../color";
import { background, drawing, hue, type Pattern } from "../canvas";
import type { Drawing } from "../drawing";
import { createSurface } from "../surface";

// What the whole quilt looks like. Patches go from one look to the next.
type Look = {
	symmetry: keyof typeof symmetries;
	swap: keyof typeof swaps;
	pieced: boolean; // whether light and dark are also swapped in half of each patch, along the diagonal
	jewels: boolean; // whether some of the stars get the accent colour
	drawing: string; // its key
};
type Point = { x: number; y: number };
type Slide = Point & { start: number; duration: number }; // x and y are how far, in pixels of the drawing. In ms
type Zoom = { patch: number; pixels: number }; // size of a patch in CSS pixels, and in pixels of the drawing
type Quilt = {
	pattern: "quilt";
	from: Look | null; // null at the very beginning, when patches appear out of nothing
	to: Look;
	order: keyof typeof orders;
	changeStart: number; // when the first patches start to turn, in server time (ms)
	nextChange: number; // when to choose the next look (ms)
	corner: Point; // of the part of the drawing in sight, before the slides
	slides: Slide[];
	zoom: { from: Zoom; to: Zoom; start: number; duration: number };
};

const lead = 700; // how long before anything starts it's chosen, so every screen has it in time (ms)

// How patches turn over.
const turnDuration = 3000; // of a quarter turn or a flip (ms)
const halfTurnDuration = 4500;
const stagger = 750; // between one ring of patches and the next (ms)
const maxRings = 6; // patches further out turn together with this ring
const changeDuration = maxRings * stagger + halfTurnDuration; // at most (ms)
const firstPause = 5000; // from the start until the second look (ms)
const pause = { min: 1500, max: 7000 }; // between the end of a change and the next one (ms). Smaller screens are done earlier

// How the part in sight slides over the drawing.
const slideSpeed = 24; // CSS pixels per second, on average
const slideDistance = { min: 3, max: 9 }; // in pixels of the drawing
const slideEase = 1200; // how long a slide takes to get up to speed and to stop (ms). The next one starts then, so the speed stays the same
const maxBend = 100; // how far a slide can turn away from the one before it, to either side. Going back would look like a stop (degrees)
const slideTries = 14; // how many places it compares, to find one with something to see

// Random, and slowly changing.
const patchSize = { min: 135, max: 235 }; // CSS pixels
const pixelsPerPatch = { min: 7, max: 13 }; // of the drawing, along each side
const jewelChance = 0.35; // how often a look has some of the accent colour
const piecedChance = 0.3; // how often patches are cut in two
// A drawing with hardly anything in it is mostly pieced and changes sooner, as there's little to see sliding by.
const sparse = { detail: 0.06, piecedChance: 1, pause: 0 }; // detail is in edges per pixel
const zoomDuration = { min: 14_000, max: 26_000 };

// How each patch is turned or mirrored: the directions on the screen of the x and y axis of the drawing.
type Turn = [number, number, number, number]; // x of the first, y of the first, x of the second, y of the second
const asIs: Turn = [1, 0, 0, 1];
const mirroredX: Turn = [-1, 0, 0, 1];
const mirroredY: Turn = [1, 0, 0, -1];
const quarter: Turn = [0, 1, -1, 0];
const half: Turn = [-1, 0, 0, -1];
const threeQuarters: Turn = [0, -1, 1, 0];

// For every two by two patches: top left, top right, bottom left and bottom right.
// Folded ones are also mirrored along a diagonal, which makes stars with eight points.
type Symmetry = { turns: [Turn, Turn, Turn, Turn]; fold?: "outwards" | "across" };
const mirrors: Symmetry["turns"] = [asIs, mirroredX, mirroredY, half];
const pinwheels: Symmetry["turns"] = [asIs, quarter, threeQuarters, half];
const folded = (turns: Symmetry["turns"], fold?: Symmetry["fold"]): Symmetry => ({ turns, fold });
const symmetries = {
	mirror: folded(mirrors),
	star: folded(mirrors, "outwards"),
	diamond: folded(mirrors, "across"),
	pinwheel: folded(pinwheels),
	whirl: folded(pinwheels, "across"),
	glide: folded([asIs, mirroredY, mirroredX, half]),
};

const isOdd = (value: number) => Math.abs(value % 2) === 1;

// Which patches have light and dark swapped. The middle of the screen is the corner of patch 0, 0.
const swaps = {
	checks: (x: number, y: number) => isOdd(x + y),
	stars: (x: number, y: number) => isOdd(Math.floor((x + 1) / 2) + Math.floor((y + 1) / 2)), // two by two
	rings: (x: number, y: number) => isOdd(ringOf(x, y)),
	bars: (_: number, y: number) => isOdd(Math.floor((y + 1) / 2)),
};

// Which patches get the accent colour: the four around the middle, and every other star from there.
const isJewel = (x: number, y: number) => !isOdd(Math.floor((x + 1) / 2)) && !isOdd(Math.floor((y + 1) / 2));

// Distance from the middle in patches, where the four around it are 0.
const fromMiddle = (index: number) => (index < 0 ? -index - 1 : index);
const ringOf = (x: number, y: number) => Math.max(fromMiddle(x), fromMiddle(y));

// How many rings late each patch turns.
const orders = {
	rings: ringOf,
	diamonds: (x: number, y: number) => (fromMiddle(x) + fromMiddle(y)) * 0.8,
	checks: (x: number, y: number) => ringOf(x, y) * 0.7 + (isOdd(x + y) ? 2 : 0),
	rows: (x: number, y: number) => fromMiddle(y) + fromMiddle(x) * 0.3,
};

const surface = createSurface();
const extraPixels = pixelsPerPatch.max + 2; // how much further than the drawing its images continue

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);
// Starts and stops gently. Goes from 0 to 1, like its input.
const ease = (progress: number) => (1 - Math.cos(clamp(progress) * Math.PI)) / 2;
const wrap = (value: number, size: number) => ((value % size) + size) % size;
const pickRandom = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const pickOther = <T extends string>(options: { [name in T]: unknown }, current?: T) =>
	pickRandom((Object.keys(options) as T[]).filter((name) => name !== current));

// The drawing as images, for quick drawing. It continues on its opposite edge, so there's always enough to see.
type Cloth = {
	key: string;
	masks: HTMLCanvasElement[]; // for each shade, where it is
	common: number; // the most common shade
	rare: number; // the least common one that's in it
	colors: string; // of the images
	images: HTMLCanvasElement[]; // plain, swapped, and the same two with the accent colour
};
// The last few, so the old one is still there while patches turn over to a new one.
let cloths: Cloth[] = [];
let keyed: { drawing: Drawing; key: string } | null = null;

// Changes when the drawing is edited, even though its id stays the same.
function keyOf(value: Drawing) {
	if (keyed?.drawing !== value) {
		let hash = value.width;
		for (const shade of value.shades) hash = (Math.imul(hash, 31) + shade + 1) | 0;
		keyed = { drawing: value, key: `${value.id} ${hash}` };
	}
	return keyed.key;
}

function newCanvas(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

function makeCloth(value: Drawing, key: string): Cloth {
	const width = value.width + extraPixels;
	const height = value.height + extraPixels;
	const masks = [0, 1, 2].map((shade) => {
		const mask = newCanvas(width, height);
		const context = mask.getContext("2d")!;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const i = (y % value.height) * value.width + (x % value.width);
				if (value.shades[i] === shade) context.fillRect(x, y, 1, 1);
			}
		}
		return mask;
	});
	const counts = [0, 1, 2].map((shade) => value.shades.filter((other) => other === shade).length);
	const common = counts.indexOf(Math.max(...counts));
	const rare = counts.indexOf(Math.min(...counts.filter((count) => count > 0)));
	const images = Array.from({ length: 4 }, () => newCanvas(width, height));
	return { key, masks, common, rare, colors: "", images };
}

function paint(canvas: HTMLCanvasElement, masks: HTMLCanvasElement[], colors: string[]) {
	const context = canvas.getContext("2d")!;
	context.clearRect(0, 0, canvas.width, canvas.height);
	masks.forEach((mask, shade) => {
		// Colours everything that's still empty, then only keeps that where the mask is.
		const layer = newCanvas(canvas.width, canvas.height);
		const layerContext = layer.getContext("2d")!;
		layerContext.drawImage(mask, 0, 0);
		layerContext.globalCompositeOperation = "source-in";
		layerContext.fillStyle = colors[shade];
		layerContext.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(layer, 0, 0);
	});
}

// In the current colours. Someone who joins during a change to a new drawing doesn't have the old one.
function clothFor(key: string, current: Drawing): Cloth {
	const currentKey = keyOf(current);
	if (!cloths.some((cloth) => cloth.key === currentKey)) {
		cloths = [...cloths, makeCloth(current, currentKey)].slice(-3);
	}
	const cloth = cloths.find((cloth) => cloth.key === key) ?? cloths.find((cloth) => cloth.key === currentKey)!;
	const { darker, base, lighter, lightest, accent } = palette(hue);
	// The most common shade always gets a different colour when swapped, or there would be nothing to see.
	const plain = [darker, cloth.common === 1 ? lighter : base, lightest];
	const swapped = cloth.common === 1 ? [lighter, darker, lightest] : [lighter, base, darker];
	const withAccent = (colors: string[]) =>
		colors.map((color, shade) => (shade === cloth.rare && shade !== cloth.common ? accent : color));
	const faces = [plain, swapped, withAccent(plain), withAccent(swapped)];
	const colors = faces.join();
	if (cloth.colors !== colors) {
		cloth.colors = colors;
		faces.forEach((face, i) => paint(cloth.images[i], cloth.masks, face));
	}
	return cloth;
}

// How much there is to see in this part of the drawing: the number of edges between different shades.
function detailAt({ width, height, shades }: Drawing, corner: Point, size: number) {
	const shadeAt = (x: number, y: number) => shades[wrap(y, height) * width + wrap(x, width)];
	let edges = 0;
	for (let y = Math.round(corner.y); y < corner.y + size; y++) {
		for (let x = Math.round(corner.x); x < corner.x + size; x++) {
			if (shadeAt(x, y) !== shadeAt(x + 1, y)) edges++;
			if (shadeAt(x, y) !== shadeAt(x, y + 1)) edges++;
		}
	}
	return edges;
}

function randomZoom(): Zoom {
	const pixels = Math.round(random(pixelsPerPatch.min, pixelsPerPatch.max));
	return { patch: random(patchSize.min, patchSize.max), pixels };
}

// Goes to whole pixels of the drawing. Compares a few places and takes the one with the most to see.
function nextSlide(current: Drawing, corner: Point, { patch, pixels }: Zoom, start: number, last?: Slide): Slide {
	const options = Array.from({ length: slideTries }, () => {
		const bend = (random(-maxBend, maxBend) * Math.PI) / 180;
		const angle = last ? Math.atan2(last.y, last.x) + bend : random(0, 2 * Math.PI);
		const distance = random(slideDistance.min, slideDistance.max);
		const x = Math.round(Math.cos(angle) * distance);
		const y = Math.round(Math.sin(angle) * distance);
		const detail = (part: number) => detailAt(current, { x: corner.x + x * part, y: corner.y + y * part }, pixels);
		return { x, y, detail: Math.min(detail(1), 2 * detail(0.5)) };
	});
	const { x, y } = options.reduce((best, option) => (option.detail > best.detail ? option : best));
	const duration = ((Math.hypot(x, y) * (patch / pixels)) / slideSpeed) * 1000 + slideEase;
	return { x, y, start, duration };
}

const isSparse = (current: Drawing) => detailAt(current, { x: 0, y: 0 }, 64) < sparse.detail * 64 ** 2;

function nextLook(current: Drawing, before?: Look): Look {
	return {
		symmetry: pickOther(symmetries, before?.symmetry),
		swap: before && Math.random() < 0.5 ? before.swap : pickOther(swaps, before?.swap),
		pieced: Math.random() < (isSparse(current) ? sparse.piecedChance : piecedChance),
		jewels: Math.random() < jewelChance,
		drawing: keyOf(current),
	};
}

// The part of a slide that's done, from 0 to 1. Speeds up, keeps the same speed, and slows down.
function slidePart(elapsed: number, duration: number) {
	const time = Math.min(Math.max(elapsed, 0), duration);
	const left = duration - time;
	const ease = Math.min(slideEase, duration / 2);
	if (time < ease) return time ** 2 / (2 * ease) / (duration - ease);
	if (left < ease) return 1 - left ** 2 / (2 * ease) / (duration - ease);
	return (time - ease / 2) / (duration - ease);
}

const addSlides = (corner: Point, slides: Slide[], now = Infinity): Point =>
	slides.reduce((sum, { x, y, start, duration }) => {
		const progress = slidePart(now - start, duration);
		return { x: sum.x + x * progress, y: sum.y + y * progress };
	}, corner);

const zoomAt = ({ from, to, start, duration }: Quilt["zoom"], now: number): Zoom => {
	const progress = ease((now - start) / duration);
	return {
		patch: from.patch + (to.patch - from.patch) * progress,
		pixels: from.pixels + (to.pixels - from.pixels) * progress,
	};
};

const nextZoom = (from: Zoom, now: number): Quilt["zoom"] => ({
	from,
	to: randomZoom(),
	start: now + lead,
	duration: random(zoomDuration.min, zoomDuration.max),
});

function start(current: Drawing, now: number): Quilt {
	const zoom = randomZoom();
	const corner = { x: Math.floor(random(0, current.width)), y: Math.floor(random(0, current.height)) };
	return {
		pattern: "quilt",
		from: null,
		to: nextLook(current),
		order: "rings",
		changeStart: now - turnDuration / 2, // so the first patches open straight away
		nextChange: now + firstPause,
		corner,
		slides: [nextSlide(current, corner, zoom, now)],
		zoom: nextZoom(zoom, now),
	};
}

// What one patch looks like once it's at rest.
function patchOf(look: Look, x: number, y: number) {
	const { turns, fold } = symmetries[look.symmetry];
	const cut = fold ?? (look.pieced ? "across" : undefined); // where its two halves meet
	const face = (swaps[look.swap](x, y) ? 1 : 0) + (look.jewels && isJewel(x, y) ? 2 : 0); // index of the image
	return {
		turn: turns[(isOdd(y) ? 2 : 0) + (isOdd(x) ? 1 : 0)],
		fold,
		cut,
		face,
		otherFace: look.pieced ? face ^ 1 : face,
	};
}

// How far to turn from one to the other, in quarters clockwise. Null if one is the mirror image of the other.
function quartersBetween([a, b, c, d]: Turn, [toA, toB, toC, toD]: Turn) {
	if (a * d - b * c !== toA * toD - toB * toC) return null;
	const straight = a * toA + b * toB; // 1 for the same direction, -1 for the opposite, 0 for a quarter turn
	if (straight !== 0) return straight === 1 ? 0 : 2;
	return a * toB - b * toA;
}

export const quilt: Pattern<Quilt> = {
	name: "quilt",
	items: surface.items,

	next(current, now) {
		if (!drawing) return null;
		if (!current) return start(drawing, now);
		const { to, changeStart, nextChange, corner, slides, zoom } = current;

		const last = slides[slides.length - 1];
		if (now >= last.start + last.duration - slideEase - lead) {
			// Slides that ended a while ago become part of the corner.
			const isDone = (slide: Slide) => slide.start + slide.duration < now - 1000;
			const added = nextSlide(
				drawing,
				addSlides(corner, slides),
				zoom.to,
				last.start + last.duration - slideEase,
				last,
			);
			return {
				...current,
				corner: addSlides(corner, slides.filter(isDone)),
				slides: [...slides.filter((slide) => !isDone(slide)), added],
			};
		}

		if (now >= zoom.start + zoom.duration) return { ...current, zoom: nextZoom(zoom.to, now) };

		const key = keyOf(drawing);
		const isResting = now >= changeStart + changeDuration;
		if (now >= nextChange || (isResting && key !== to.drawing)) {
			return {
				...current,
				from: to,
				to: nextLook(drawing, to),
				order: pickOther(orders),
				changeStart: now + lead,
				nextChange:
					now + lead + changeDuration + (isSparse(drawing) ? sparse.pause : random(pause.min, pause.max)),
			};
		}
		return null;
	},

	draw(scene, now, view) {
		background.fillColor = new paper.Color(palette(hue).base); // in sight where patches turn
		const context = surface.begin(view);
		if (!drawing) return;
		const { from, to, order, changeStart } = scene;
		context.imageSmoothingEnabled = false; // sharp pixels

		const { patch: size, pixels } = zoomAt(scene.zoom, now);
		const corner = addSlides(scene.corner, scene.slides, now);
		const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
		const cloth = { from: from && clothFor(from.drawing, drawing), to: clothFor(to.drawing, drawing) };
		const base = context.getTransform();
		// Whole pixels of the screen, so there are no thin lines between patches.
		const snap = (value: number) => Math.round(value * base.a) / base.a;

		function drawPatch(x: number, y: number) {
			const left = snap(middle.x + x * size);
			const top = snap(middle.y + y * size);
			const width = snap(middle.x + (x + 1) * size) - left;
			const height = snap(middle.y + (y + 1) * size) - top;

			const after = patchOf(to, x, y);
			const before = from && patchOf(from, x, y);
			const sameFace =
				before &&
				before.fold === after.fold &&
				before.face === after.face &&
				before.otherFace === after.otherFace &&
				from!.drawing === to.drawing;
			const quarters = sameFace ? quartersBetween(before!.turn, after.turn) : null;

			const late = Math.min(orders[order](x, y), maxRings) * stagger;
			const duration = quarters === 2 ? halfTurnDuration : turnDuration;
			const progress = ease((now - changeStart - late) / duration);
			const isBefore = progress < 0.5;
			let patch = after;
			let angle = 0;
			let scaleX = 1;
			let scaleY = 1;
			if (progress < 1 && quarters !== 0) {
				if (quarters === null) {
					// Flips over like a card, with the new face on the back.
					if (isBefore && !before) return;
					if (isBefore) patch = before!;
					const squeeze = Math.abs(Math.cos(progress * Math.PI));
					if (isOdd(x + y)) scaleX = squeeze;
					else scaleY = squeeze;
				} else {
					// Shrinks a little halfway, so its corners stay clear of the other patches.
					patch = before!;
					angle = (quarters * progress * Math.PI) / 2;
					scaleX = scaleY = 1 / (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)));
				}
			}

			const images = (isBefore ? cloth.from : cloth.to)!.images;
			const sourceX = wrap(corner.x, images[0].width - extraPixels);
			const sourceY = wrap(corner.y, images[0].height - extraPixels);
			const drawFace = (face: number) =>
				context.drawImage(images[face], sourceX, sourceY, pixels, pixels, -0.5, -0.5, 1, 1);
			// From here on the patch goes from -0.5 to 0.5.
			context.setTransform(base);
			context.translate(left + width / 2, top + height / 2);
			context.scale(width * scaleX, height * scaleY);
			if (angle) context.rotate(angle);
			context.transform(...patch.turn, 0, 0);
			drawFace(patch.face);
			if (!patch.cut) return;
			// The other half goes over it.
			context.save();
			context.beginPath();
			if (patch.cut === "across") trace(context, [-0.5, -0.5, 0.5, -0.5, -0.5, 0.5]);
			else trace(context, [-0.5, -0.5, 0.5, 0.5, 0.5, -0.5]);
			context.clip();
			if (patch.fold === "across") context.transform(0, -1, -1, 0, 0, 0);
			if (patch.fold === "outwards") context.transform(0, 1, 1, 0, 0, 0);
			drawFace(patch.otherFace);
			context.restore();
		}

		const columns = Math.ceil(view.width / 2 / size);
		const rows = Math.ceil(view.height / 2 / size);
		for (let y = -rows; y < rows; y++) {
			for (let x = -columns; x < columns; x++) drawPatch(x, y);
		}
	},
};

function trace(context: CanvasRenderingContext2D, [x1, y1, x2, y2, x3, y3]: number[]) {
	context.moveTo(x1, y1);
	context.lineTo(x2, y2);
	context.lineTo(x3, y3);
}
