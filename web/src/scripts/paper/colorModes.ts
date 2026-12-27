// Works out the colour and brightness of all screens from the settings and the time. Every screen does this by itself,
// and they agree because the time is the server's.
import type { Color } from "../color";
import type { Settings } from "./settings";

const hourMs = 60 * 60 * 1000;
const driftPeriod = 25 * 60 * 1000; // once around the colour wheel (ms)
const sleepFade = 5 * 60 * 1000; // how long it takes to fade to black (ms). Less if it's set to sleep sooner

const red = 0;
const orange = 28; // also gives the warm whites, with a low saturation
const blue = 215; // also gives the cool whites

// The colour at some moments of the day, and gradual changes in between. Blue and orange are on opposite sides of the
// colour wheel, so the hue only switches while everything is white. Otherwise it would pass through green or purple.
// Orange to red is the exception, as those are neighbours.
const day: (Color & { hour: number })[] = [
	{ hour: 0, hue: red, saturation: 1, brightness: 0.15 },
	{ hour: 5, hue: red, saturation: 1, brightness: 0.15 },
	// Dawn: the red turns pink, then a dim white, and then it gets brighter and more blue.
	{ hour: 5.75, hue: red, saturation: 0.5, brightness: 0.3 },
	{ hour: 6.5, hue: red, saturation: 0, brightness: 0.55 },
	{ hour: 6.5, hue: blue, saturation: 0, brightness: 0.55 },
	{ hour: 7.25, hue: blue, saturation: 0.5, brightness: 0.8 },
	{ hour: 8, hue: blue, saturation: 0.9, brightness: 1 },
	{ hour: 9, hue: blue, saturation: 0.8, brightness: 1 },
	{ hour: 10.5, hue: blue, saturation: 0.25, brightness: 1 }, // cool white
	{ hour: 13, hue: blue, saturation: 0, brightness: 1 }, // neutral white
	{ hour: 13, hue: orange, saturation: 0, brightness: 1 },
	{ hour: 15.5, hue: orange, saturation: 0.25, brightness: 1 }, // warm white
	{ hour: 17.5, hue: orange, saturation: 0.5, brightness: 0.95 },
	{ hour: 19.5, hue: orange, saturation: 1, brightness: 0.85 },
	{ hour: 21.5, hue: red, saturation: 1, brightness: 0.45 },
	{ hour: 23, hue: red, saturation: 1, brightness: 0.15 },
	{ hour: 24, hue: red, saturation: 1, brightness: 0.15 },
];

// Any hour, also past midnight. 13.5 is half past one in the afternoon.
export function daylightAt(hour: number): Color {
	const time = ((hour % 24) + 24) % 24;
	const next = day.findIndex((moment) => moment.hour > time);
	const from = day[next - 1];
	const to = day[next];
	const progress = (time - from.hour) / (to.hour - from.hour);
	const mix = (a: number, b: number) => a + (b - a) * progress;
	return {
		hue: mix(from.hue, to.hue),
		saturation: mix(from.saturation, to.saturation),
		brightness: mix(from.brightness, to.brightness),
	};
}

// The hour where the server is, as phones can be set to another time zone. The offset is how many minutes that zone is
// ahead of UTC.
export const localHour = (time: number, utcOffset: number) => ((time + utcOffset * 60 * 1000) / hourMs) % 24;

// The central hue, and how saturated and bright everything is compared to normal.
export function currentColor(settings: Settings, time: number, utcOffset: number): Color {
	const { colorMode, hue, colorSince } = settings;
	if (colorMode === "daylight") return daylightAt(localHour(time, utcOffset));
	if (colorMode === "custom") return { hue, saturation: 1, brightness: 1 };
	// Clocks can be slightly behind the server's, so it can seem to start in the future.
	const turns = Math.max(time - colorSince, 0) / driftPeriod;
	return { hue: (hue + turns * 360) % 360, saturation: 1, brightness: 1 };
}

// From 1 down to 0, just before all screens go to sleep.
export function sleepBrightness({ sleepAt, sleepSince }: Settings, time: number) {
	if (sleepAt === null) return 1;
	if (time >= sleepAt) return 0;
	const fade = Math.min(sleepFade, sleepAt - sleepSince);
	return Math.min((sleepAt - time) / fade, 1);
}
