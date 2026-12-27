import NoSleep from "nosleep.js";

// Full screen and stay awake. Browsers drop both when you open another page, and only
// allow them after a tap, so the choice is saved and applied again on the next tap.

type Setting = "fullscreen" | "awake";

export const isOn = (setting: Setting) => localStorage.getItem(setting) === "on";
export const setOn = (setting: Setting, on: boolean) => localStorage.setItem(setting, on ? "on" : "off");

// Older browsers only have the webkit-prefixed versions.
const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
const doc = document as Document & {
	webkitFullscreenElement?: Element;
	webkitExitFullscreen?: () => void;
};

export const canFullscreen = !!(root.requestFullscreen || root.webkitRequestFullscreen);

const isFullscreen = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);

async function applyFullscreen() {
	if (!canFullscreen || isFullscreen() === isOn("fullscreen")) return;
	if (isFullscreen()) await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
	else await (root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen?.());
}

// The Wake Lock API only exists on HTTPS or localhost. Phones load this page over plain
// HTTP, so they fall back to NoSleep, which plays a tiny hidden video instead.
const noSleep = "wakeLock" in navigator ? null : new NoSleep();
let wakeLock: WakeLockSentinel | null = null;
let requesting = false;

async function applyAwake() {
	const on = isOn("awake");
	if (noSleep) {
		if (on) {
			await noSleep.enable();
			if (!isOn("awake")) noSleep.disable(); // switched off in the meantime
		} else if (noSleep.isEnabled) noSleep.disable();
		return;
	}
	if (!on) {
		await wakeLock?.release();
	} else if (!requesting && (!wakeLock || wakeLock.released)) {
		requesting = true;
		try {
			wakeLock = await navigator.wakeLock.request("screen");
		} finally {
			requesting = false;
		}
		// It may have been switched off while the request was pending.
		if (!isOn("awake")) await wakeLock.release();
	}
}

// Whether it really works right now. It can be saved as on while the browser has dropped it.
export const isActive = (setting: Setting) =>
	setting === "fullscreen" ? isFullscreen() : noSleep ? noSleep.isEnabled : !!wakeLock && !wakeLock.released;

// Calls the listener whenever that may have changed.
const listeners: (() => void)[] = [];
export const onScreenChange = (listener: () => void) => listeners.push(listener);
const notify = () => listeners.forEach((listener) => listener());
document.addEventListener("fullscreenchange", notify);
document.addEventListener("webkitfullscreenchange", notify);

const warn = (error: unknown) => console.warn(error);

// Only works right after a tap or a key press.
export function applyScreen() {
	applyFullscreen().catch(warn).then(notify);
	applyAwake().catch(warn).then(notify);
}
document.addEventListener("click", applyScreen);

// The lock is also dropped when the page is hidden, so take it again on return.
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible") applyAwake().catch(warn);
});
