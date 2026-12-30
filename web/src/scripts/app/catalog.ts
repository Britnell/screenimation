// Every pattern, in the order of the menu. To add one, put its file in ./patterns and add it here.
import type { Pattern } from "./canvas";
import { arms } from "./patterns/arms";
import { bauhaus } from "./patterns/bauhaus";
import { blocks } from "./patterns/blocks";
import { curtain } from "./patterns/curtain";
import { gates } from "./patterns/gates";
import { gears } from "./patterns/gears";
import { hilbert } from "./patterns/hilbert";
import { koi } from "./patterns/koi";
import { lava } from "./patterns/lava";
import { marbling } from "./patterns/marbling";
import { maze } from "./patterns/maze";
import { metro } from "./patterns/metro";
import { moons } from "./patterns/moons";
import { ripples } from "./patterns/ripples";
import { stars } from "./patterns/stars";
import { sunflower } from "./patterns/sunflower";
import { tile } from "./patterns/tile";
import { tracks } from "./patterns/tracks";
import { wavefunction } from "./patterns/wavefunction";
import { weave } from "./patterns/weave";

export type Entry = {
	pattern: Pattern<any>;
	label: string;
	// Only for whoever makes patterns, the menu treats them all the same.
	// "each": every screen shows its own, around its own middle. "across": one big picture over all screens.
	// "groups": one picture over the screens of a group, and the same one for every group. All should become this.
	kind: "each" | "across" | "groups";
	options?: ("mazeSize" | "gridSize" | "pixelSize" | "tileSize" | "foldSize" | "moonSize" | "drawing")[]; // settings that only matter for this pattern. At most one size
};

export const catalog: Entry[] = [
	{ pattern: arms, label: "Arms", kind: "each", options: ["gridSize"] },
	{ pattern: maze, label: "Maze", kind: "groups", options: ["mazeSize"] },
	{ pattern: wavefunction, label: "Wavefunction", kind: "across", options: ["drawing", "pixelSize"] },
	{ pattern: marbling, label: "Marbling", kind: "groups" },
	{ pattern: moons, label: "Moons", kind: "groups", options: ["moonSize"] },
	{ pattern: bauhaus, label: "Bauhaus", kind: "groups" },
	{ pattern: hilbert, label: "Hilbert", kind: "groups", options: ["foldSize"] },
	{ pattern: lava, label: "Lava", kind: "groups" },
	{ pattern: gates, label: "Gates", kind: "each" },
	{ pattern: sunflower, label: "Sunflower", kind: "each" },
	{ pattern: tile, label: "Tile", kind: "each", options: ["drawing", "tileSize"] },
	{ pattern: stars, label: "Stars", kind: "each" },
	{ pattern: blocks, label: "Blocks", kind: "each" },
	{ pattern: weave, label: "Weave", kind: "each" },
	{ pattern: koi, label: "Koi", kind: "across" },
	{ pattern: gears, label: "Gears", kind: "across" },
	{ pattern: tracks, label: "Tracks", kind: "across" },
	{ pattern: metro, label: "Metro", kind: "across" },
	{ pattern: ripples, label: "Ripples", kind: "across" },
	{ pattern: curtain, label: "Curtain", kind: "across" },
];
