// The sleep timer: all screens fade to black, until someone wakes them up.
import { changeSettings, onChange, serverTime, settings } from "../canvas";
import { find, findAll } from "./dom";

const left = find("#sleep-left");
const off = find<HTMLButtonElement>("#sleep-off");
const tab = find("#tab-sleep span");
const buttons = findAll<HTMLButtonElement>("#sleep-times button");

const minutesLeft = () =>
	settings.sleepAt === null ? null : Math.max(Math.ceil((settings.sleepAt - serverTime()) / 60_000), 0);

export const isAsleep = () => settings.sleepAt !== null && serverTime() >= settings.sleepAt;
export const wakeUp = () => changeSettings({ sleepAt: null });

// The time left, also in the tab, so it can be seen from everywhere.
export function tickSleep() {
	const minutes = minutesLeft();
	off.disabled = !minutes; // once asleep, there's a button to wake up
	const text = isAsleep() ? "The time is up" : minutes === null ? "The sleep timer is off" : `Dark in ${minutes} min`;
	if (left.textContent !== text) left.textContent = text;
	const label = minutes ? `${minutes} min` : "Sleep";
	if (tab.textContent !== label) tab.textContent = label;
}

// Which one was chosen follows from when it was set.
function showSettings() {
	const { sleepAt, sleepSince } = settings;
	const chosen = sleepAt === null || isAsleep() ? null : Math.round((sleepAt - sleepSince) / 60_000);
	for (const button of buttons)
		button.setAttribute("aria-checked", String(Number(button.dataset.minutes) === chosen));
	tickSleep();
}

for (const button of buttons) {
	button.addEventListener("click", () => {
		const now = serverTime();
		changeSettings({ sleepAt: now + Number(button.dataset.minutes) * 60_000, sleepSince: now });
	});
}
off.addEventListener("click", wakeUp);

onChange((change) => {
	if (change === "settings") showSettings();
});
