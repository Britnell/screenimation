// The sleep timer: all screens fade to black, until someone wakes them up.
import { changeSettings, onChange, serverTime, settings } from "../canvas";
import { find, findAll } from "./dom";

const left = find("#sleep-left");
const buttons = findAll<HTMLButtonElement>("#sleep-times button");

const minutesLeft = () =>
	settings.sleepAt === null ? null : Math.max(Math.ceil((settings.sleepAt - serverTime()) / 60_000), 0);

export const isAsleep = () => settings.sleepAt !== null && serverTime() >= settings.sleepAt;
export const wakeUp = () => changeSettings({ sleepAt: null });

export function tickSleep() {
	const minutes = minutesLeft();
	const text = minutes === null ? "" : isAsleep() ? "All screens are dark" : `Dark in ${minutes} min`;
	if (left.textContent !== text) left.textContent = text;
}

// Which one was chosen follows from when it was set. None of them once it's dark, as then there's a button to wake up.
function showSettings() {
	const { sleepAt, sleepSince } = settings;
	const chosen = sleepAt === null ? 0 : isAsleep() ? null : Math.round((sleepAt - sleepSince) / 60_000);
	for (const button of buttons)
		button.setAttribute("aria-checked", String(Number(button.dataset.minutes) === chosen));
	tickSleep();
}

for (const button of buttons) {
	button.addEventListener("click", () => {
		const minutes = Number(button.dataset.minutes);
		if (!minutes) return wakeUp();
		const now = serverTime();
		changeSettings({ sleepAt: now + minutes * 60_000, sleepSince: now });
	});
}

onChange((change) => {
	if (change === "settings") showSettings();
});
