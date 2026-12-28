// Small helpers for the sections of the menu.
export const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
export const findAll = <T extends HTMLElement = HTMLElement>(selector: string) => [
	...document.querySelectorAll<T>(selector),
];

// Shows the value of a slider, and fills it up to there.
export function setSlider(slider: HTMLInputElement, value: number) {
	slider.value = String(value);
	const min = Number(slider.min);
	slider.style.setProperty("--at", String((slider.valueAsNumber - min) / (Number(slider.max) - min)));
}
