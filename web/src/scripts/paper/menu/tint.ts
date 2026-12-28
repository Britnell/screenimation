// Keeps the preview pictures in the colour of the moment. The menu itself is always grey, see Menu.astro.
import { palette } from "../../color";
import { hue } from "../canvas";

const listeners: (() => void)[] = [];
export const onTint = (listener: () => void) => listeners.push(listener);

let latest = "";

// Cheap if nothing changed, so it can be called with every frame. Whole degrees, or daylight would make old phones paint
// the pictures again all the time.
export function updateTint() {
	const { lighter } = palette(Math.round(hue));
	if (lighter === latest) return;
	latest = lighter;
	document.documentElement.style.setProperty("--preview", lighter);
	listeners.forEach((listener) => listener());
}
