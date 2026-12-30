// Everything that can be set from the menu, on any screen, for all of them. The server keeps it and imports this file
// too, so nothing here can use the browser.

// custom: the chosen hue. daylight: follows the time of day.
export const colorModes = ["custom", "daylight"] as const;
export type ColorMode = (typeof colorModes)[number];

export type Settings = {
	colorMode: ColorMode;
	hue: number; // the central hue in custom mode
	brightness: number; // of all screens, from 0.1 to 1
	mazeSize: number; // of the tiles in the maze animation, in CSS pixels. Every run varies it a little
	gridSize: number; // between arms in the arms animation, in CSS pixels
	pixelSize: number; // of the wavefunction animation, in CSS pixels
	tileSize: number; // of the tile animation, in CSS pixels
	foldSize: number; // of the squares that the line in the hilbert animation folds up in, in CSS pixels
	moonSize: number; // the most between moons in the moons animation, in CSS pixels
	blockSize: number; // of the blocks animation. 60 is normal, and others zoom in or out
	shuffle: boolean; // moves on to another pattern by itself
	shuffleMinutes: number; // how long each pattern stays
	shuffleSkip: string[]; // names of patterns that shuffle leaves out. New patterns are in by default
	sleepAt: number | null; // when all screens have faded to black, in server time (ms). Null is never
	sleepSince: number; // when sleepAt was last changed, as the fade can't start before that. Only the server sets it
};

export const defaultSettings: Settings = {
	colorMode: "custom",
	hue: 0,
	brightness: 1,
	mazeSize: 40,
	gridSize: 200,
	pixelSize: 40,
	tileSize: 200,
	foldSize: 62,
	moonSize: 75,
	blockSize: 60,
	shuffle: false,
	shuffleMinutes: 5,
	shuffleSkip: [],
	sleepAt: null,
	sleepSince: 0,
};
