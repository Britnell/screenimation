// Everything that can be set from the menu, on any screen, for all of them. The server keeps it and imports this file
// too, so nothing here can use the browser.

// custom: the chosen hue. daylight: follows the time of day. drift: slowly wanders around the colour wheel.
export const colorModes = ["custom", "daylight", "drift"] as const;
export type ColorMode = (typeof colorModes)[number];

export type Settings = {
	colorMode: ColorMode;
	hue: number; // the central hue in custom mode, and where drift starts from
	accent: number; // how far the accent colour is from the central hue, in degrees
	brightness: number; // of all screens, from 0.1 to 1
	gridSize: number; // between arms in the arms animation, in CSS pixels
	pixelSize: number; // of the wave animation, in CSS pixels
	shuffle: boolean; // moves on to another pattern by itself
	shuffleMinutes: number; // how long each pattern stays
	shuffleSkip: string[]; // names of patterns that shuffle leaves out. New patterns are in by default
	sleepAt: number | null; // when all screens have faded to black, in server time (ms). Null is never
	// When these were last changed, in server time (ms). Only the server sets them.
	colorSince: number; // the colour mode or hue, as drift starts from there
	sleepSince: number; // sleepAt, as the fade can't start before that
};

export const defaultSettings: Settings = {
	colorMode: "custom",
	hue: 0,
	accent: 40,
	brightness: 1,
	gridSize: 300,
	pixelSize: 40,
	shuffle: false,
	shuffleMinutes: 5,
	shuffleSkip: [],
	sleepAt: null,
	colorSince: 0,
	sleepSince: 0,
};
