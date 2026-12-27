// Every pattern, in the order of the menu. To add one, put its file in ./patterns and add it here.
import type { Pattern } from "./canvas";
import { arms } from "./patterns/arms";
import { curtain } from "./patterns/curtain";
import { gates } from "./patterns/gates";
import { lava } from "./patterns/lava";
import { maze } from "./patterns/maze";
import { ripples } from "./patterns/ripples";
import { wave } from "./patterns/wave";

export type Entry = {
	pattern: Pattern<any>;
	label: string;
	// "each": every screen shows its own, around its own middle. "across": one big picture over all screens.
	kind: "each" | "across";
	options?: ("gridSize" | "pixelSize" | "drawing")[]; // settings that only matter for this pattern
};

export const catalog: Entry[] = [
	{ pattern: wave, label: "Wave", kind: "each", options: ["drawing", "pixelSize"] },
	{ pattern: maze, label: "Maze", kind: "each" },
	{ pattern: arms, label: "Arms", kind: "each", options: ["gridSize"] },
	{ pattern: gates, label: "Gates", kind: "each" },
	{ pattern: ripples, label: "Ripples", kind: "across" },
	{ pattern: lava, label: "Lava", kind: "across" },
	{ pattern: curtain, label: "Curtain", kind: "across" },
];
