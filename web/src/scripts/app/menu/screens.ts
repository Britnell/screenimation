// The view to rearrange the screens: each one is a rectangle that can be dragged to its place in the room, and there's
// the centre point. It covers everything else while it's open.
// The server keeps the positions and sends them to every screen on each change.
import { layout, move, onChange, ownId, resetCenter, showNumbers } from "../canvas";
import { find } from "./dom";

const maxScale = 0.4; // one or two screens would fill the map, without room to drag

const view = find("#arrange");
const map = find("#layout");
const centerMark = find("#center");
const resetButton = find("#reset-center");

let drag: { id: string; pointer: number; grabX: number; grabY: number; x: number; y: number } | null = null;
let zoom = { scale: 1, x: 0, y: 0 }; // x and y are the point in the middle of the map
const boxes = new Map<string, HTMLElement>();

// What can be dragged: a screen or the centre point.
const findItem = (id?: string) => (id === "center" ? layout.center : layout.screens.find((screen) => screen.id === id));

export const isArranging = () => !view.hidden;

// Every screen shows its number in the meantime.
export function setArranging(on: boolean) {
	view.hidden = !on;
	showNumbers(on);
	drawLayout();
}

function drawLayout() {
	const { clientWidth, clientHeight } = map;
	if (!clientWidth) return; // not in view
	const { screens, bounds, center } = layout;
	// Fit all screens and the centre point, with room to drag. Not during a drag, or they'd move under the finger.
	if (!drag && screens.length) {
		const left = Math.min(bounds.x, center.x);
		const top = Math.min(bounds.y, center.y);
		const right = Math.max(bounds.x + bounds.width, center.x);
		const bottom = Math.max(bounds.y + bounds.height, center.y);
		const fit = Math.min(clientWidth / (right - left), clientHeight / (bottom - top));
		zoom = { scale: Math.min(fit * 0.85, maxScale), x: (left + right) / 2, y: (top + bottom) / 2 };
	}
	const position = (element: HTMLElement, x: number, y: number) => {
		element.style.left = `${clientWidth / 2 + (x - zoom.x) * zoom.scale}px`;
		element.style.top = `${clientHeight / 2 + (y - zoom.y) * zoom.scale}px`;
	};
	position(centerMark, center.x, center.y);
	const fromMiddle = Math.hypot(center.x - bounds.x - bounds.width / 2, center.y - bounds.y - bounds.height / 2);
	resetButton.hidden = fromMiddle < 1;

	for (const [id, box] of boxes) {
		if (screens.some((screen) => screen.id === id)) continue;
		box.remove();
		boxes.delete(id);
	}
	screens.forEach(({ id, x, y, width, height }, index) => {
		let box = boxes.get(id);
		if (!box) {
			box = document.createElement("div");
			box.dataset.id = id;
			boxes.set(id, box);
			map.append(box);
		}
		box.textContent = String(index + 1);
		box.className = id === ownId() ? "screen own" : "screen";
		box.style.width = `${width * zoom.scale}px`;
		box.style.height = `${height * zoom.scale}px`;
		position(box, x, y);
	});
}

map.addEventListener("pointerdown", (event) => {
	const box = event.target as HTMLElement;
	const id = box.dataset.id;
	const item = findItem(id);
	if (drag || !id || !item) return;
	box.setPointerCapture(event.pointerId);
	const { x, y } = item;
	drag = {
		id,
		pointer: event.pointerId,
		grabX: x - event.clientX / zoom.scale,
		grabY: y - event.clientY / zoom.scale,
		x,
		y,
	};
});
map.addEventListener("pointermove", (event) => {
	if (event.pointerId !== drag?.pointer) return;
	drag.x = drag.grabX + event.clientX / zoom.scale;
	drag.y = drag.grabY + event.clientY / zoom.scale;
	move(drag.id, drag.x, drag.y);
	drawLayout();
});
// On the document, because that's where it fires if the dragged screen leaves mid-drag.
document.addEventListener("lostpointercapture", (event) => {
	if (event.pointerId !== drag?.pointer) return;
	drag = null;
	drawLayout();
});
resetButton.addEventListener("click", resetCenter);
find("#arrange-open").addEventListener("click", () => setArranging(true));
find("#arrange-done").addEventListener("click", () => setArranging(false));
window.addEventListener("resize", drawLayout);

onChange((change) => {
	if (change !== "layout") return;
	// The finger is ahead of the server.
	const dragged = findItem(drag?.id);
	if (drag && dragged) Object.assign(dragged, { x: drag.x, y: drag.y });
	drawLayout();
});
