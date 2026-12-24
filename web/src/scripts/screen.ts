import NoSleep from "nosleep.js";

// Full screen and stay awake. Browsers drop both when you open another page, and only
// allow them after a tap, so the choice is saved and applied again on the next tap.

type Setting = "fullscreen" | "awake";

export const isOn = (setting: Setting) => localStorage.getItem(setting) === "on";
export const setOn = (setting: Setting, on: boolean) =>
	localStorage.setItem(setting, on ? "on" : "off");

// Older browsers only have the webkit-prefixed versions.
const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
const doc = document as Document & {
	webkitFullscreenElement?: Element;
	webkitExitFullscreen?: () => void;
};

export const canFullscreen = !!(root.requestFullscreen || root.webkitRequestFullscreen);

async function applyFullscreen() {
	const active = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
	if (!canFullscreen || active === isOn("fullscreen")) return;
	if (active) await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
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
		if (on) await noSleep.enable();
		else if (noSleep.isEnabled) noSleep.disable();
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

const warn = (error: unknown) => console.warn(error);

document.addEventListener("click", () => {
	applyFullscreen().catch(warn);
	applyAwake().catch(warn);
});

// The lock is also dropped when the page is hidden, so take it again on return.
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "visible") applyAwake().catch(warn);
});
