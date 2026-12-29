// A ripple is one point that sends out rings. It has its own colour (lighter or
// darker than the background), ring width, gap, number of
// rings and speed. However many rings it sends out, it counts as one ripple.
import paper from "paper";
import { baseColor, lighterAndDarker, random, toCss, type Color } from "../../color";
import { background, hue, layout, reachFrom, type Pattern } from "../canvas";

// Rings spreading from one point. Sizes are CSS pixels, and the point is in the same
// coordinates as the screens, so moving a screen doesn't move the ripple.
type Ripple = {
	x: number;
	y: number;
	color: Color; // of all its rings. The hue is relative to the chosen one, so it follows the slider
	rings: number;
	width: number; // of each ring
	gap: number; // between rings
	speed: number; // pixels per second
	start: number; // in server time (ms)
};
type Ripples = {
	pattern: "ripples";
	active: Ripple[];
	next: number; // earliest time for another ripple, in server time (ms)
};

// At the same time, counting ripples and not their rings. More screens need more ripples,
// because each ripple is often only visible on some of them.
const maxRipples = () => 2 + layout.screens.length;
const maxRings = 6;
const ringShapes: paper.Shape[] = []; // reused, and added when there are more ripples
const ringGroup = new paper.Group();

function nextRipple(now: number): Ripple {
	// On one of the screens, so it never starts unseen in a gap between them.
	const screen = layout.screens[Math.floor(Math.random() * layout.screens.length)];
	const { lighter, darker } = lighterAndDarker(0); // around 0, because the current hue is added when drawing
	return {
		x: screen.x + random(0, screen.width),
		y: screen.y + random(0, screen.height),
		color: Math.random() < 0.5 ? lighter : darker,
		rings: Math.floor(random(3, maxRings + 1)),
		width: random(10, 110), // same range as the gap, so they are even on average but can still differ a lot
		gap: random(10, 110),
		speed: random(70, 110),
		start: now + 500,
	};
}

// When the last ring has passed the furthest corner, in server time.
function rippleEnd(ripple: Ripple) {
	// There's a gap between rings, but not after the last one.
	const length = ripple.rings * ripple.width + (ripple.rings - 1) * ripple.gap;
	const distance = reachFrom(ripple) + length;
	return ripple.start + (distance / ripple.speed) * 1000;
}

export const ripples: Pattern<Ripples> = {
	name: "ripples",
	items: ringGroup,

	// Add a ripple every few seconds. At the maximum, wait for one to leave.
	next(current, now) {
		if (current && now < current.next) return null;
		const active = current?.active.filter((ripple) => now < rippleEnd(ripple)) ?? [];
		if (active.length >= maxRipples()) return null;
		return { pattern: "ripples", active: [...active, nextRipple(now)], next: now + random(3000, 9000) };
	},

	draw({ active }, now) {
		const { bounds } = layout;
		background.fillColor = new paper.Color(toCss(baseColor(hue)));
		while (ringShapes.length < active.length * maxRings) {
			const shape = new paper.Shape.Circle(new paper.Point(0, 0), 1);
			ringShapes.push(shape);
			ringGroup.addChild(shape);
		}
		ringShapes.forEach((shape, index) => {
			const ripple = active[Math.floor(index / maxRings)];
			const ring = index % maxRings;
			shape.visible = false;
			if (!ripple || ring >= ripple.rings) return;
			// Each ring starts as a dot, once the one before it and the gap have moved out.
			const spread = ((now - ripple.start) / 1000) * ripple.speed;
			const outer = spread - ring * (ripple.width + ripple.gap);
			if (outer <= 0) return;
			const inner = Math.max(outer - ripple.width, 0);
			const color = new paper.Color(toCss({ ...ripple.color, hue: hue + ripple.color.hue }));
			shape.visible = true;
			shape.position = new paper.Point(ripple.x - bounds.x, ripple.y - bounds.y);
			shape.radius = (outer + inner) / 2;
			shape.strokeWidth = outer - inner;
			shape.strokeColor = color;
			shape.fillColor = inner ? null : color;
		});
	},
};
