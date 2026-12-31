// The view to rearrange the screens: each one is a rectangle that can be dragged to its place in the room. It
// covers everything else while it's open.
// While a group is being edited, tapping a screen adds it or takes it out, and nothing can be dragged. It's the same view,
// with the screens of that group filled with its colour. Its button says "Done" then, and the other buttons are hidden.
// While the scales are being adjusted, every screen has a plus and minus button instead. All screens show a grid then.
// The server keeps the positions and sends them to every screen on each change.
import {
	addGroup,
	changeScale,
	layout,
	move,
	onChange,
	ownId,
	removeGroup,
	setGroup,
	showGrid,
	showNumbers,
} from "../canvas";
import { find, findAll } from "./dom";

const maxScale = 0.4; // one or two screens would fill the map, without room to drag

const view = find("#arrange");
const map = find("#layout");
const groupList = find("#group-list");
const groupTemplate = find<HTMLTemplateElement>("#group-template");
const screenTemplate = find<HTMLTemplateElement>("#screen-template");

let drag: { id: string; pointer: number; grabX: number; grabY: number; x: number; y: number } | null = null;
let zoom = { scale: 1, x: 0, y: 0 }; // x and y are the point in the middle of the map
let editing: string | null = null; // the name of a group
let scaling = false; // never while editing a group
// Of the groups, to tell them apart. White text is readable on all of them.
const groupColors = ["#1f8a4c", "#2f6fe0", "#c2570c", "#c2338a", "#7c4ddb", "#0b7f8f", "#cc3340", "#7d6a00"];
const colorOf = (group: string) => groupColors[(group.charCodeAt(0) - 65) % groupColors.length];
const boxes = new Map<string, HTMLElement>();

const findScreen = (id?: string) => layout.screens.find((screen) => screen.id === id);

export const isArranging = () => !view.hidden;

// Every screen shows its number in the meantime.
export function setArranging(on: boolean) {
	view.hidden = !on;
	showNumbers(on);
	setScaling(false);
	editGroup(null);
}

function setScaling(on: boolean) {
	scaling = on;
	release();
	showGrid(on);
	map.classList.toggle("scaling", on);
	drawGroups();
	drawLayout();
}

// Null goes back to moving the screens.
function editGroup(name: string | null) {
	editing = name;
	drawGroups();
	drawLayout();
}

// For the escape key, one step back: first from editing a group or adjusting the scales, then to the menu.
export function finishArranging() {
	if (editing) editGroup(null);
	else if (scaling) setScaling(false);
	else setArranging(false);
}

function drawGroups() {
	if (editing && !layout.groups.includes(editing)) editing = null; // another device removed it
	const isMoving = editing === null && !scaling;
	find("#arrange-hint").classList.toggle("hidden", !isMoving);
	find("#scale-hint").classList.toggle("hidden", !scaling);
	find("#group-hint").classList.toggle("hidden", editing === null);
	if (editing) find("#group-hint span").textContent = editing;
	const editingLabel = find("#group-editing");
	editingLabel.hidden = editing === null;
	editingLabel.textContent = `Editing group ${editing}`;
	find("#add-group").hidden = !isMoving;
	const scaleButton = find("#adjust-scale");
	scaleButton.hidden = editing !== null;
	scaleButton.classList.toggle("bright", scaling);
	scaleButton.textContent = scaling ? "Done" : "Adjust scale";
	find("#arrange-done").style.visibility = isMoving ? "" : "hidden"; // keeps its space, so the map doesn't move
	map.classList.toggle("grouping", editing !== null);
	createGroupButtons();
	for (const item of findAll("#group-list .group")) {
		const { name } = item.dataset;
		const isEditing = name === editing;
		item.hidden = !isMoving && !isEditing;
		item.classList.toggle("editing", isEditing);
		const edit = item.querySelector(".edit")!;
		edit.querySelector("span")!.textContent = isEditing ? "Done" : name!;
		edit.setAttribute("aria-label", isEditing ? `Done editing group ${name}` : `Edit group ${name}`);
		item.querySelector<HTMLElement>(".remove")!.hidden = isEditing; // next to "Done" it would look like cancel
	}
}

function createGroupButtons() {
	// Only when the groups change, as this also runs while a screen is dragged.
	const shown = findAll("#group-list .group").map(({ dataset }) => dataset.name);
	if (shown.join() === layout.groups.join()) return;
	groupList.textContent = "";
	for (const name of layout.groups) {
		groupList.append(groupTemplate.content.cloneNode(true));
		const item = groupList.lastElementChild as HTMLElement;
		item.dataset.name = name;
		item.style.setProperty("--group", colorOf(name));
		const edit = item.querySelector<HTMLElement>(".edit")!;
		edit.addEventListener("click", () => editGroup(editing === name ? null : name));
		const remove = item.querySelector<HTMLElement>(".remove")!;
		remove.setAttribute("aria-label", `Remove group ${name}`);
		remove.addEventListener("click", () => removeGroup(name));
	}
}

function drawLayout() {
	const { clientWidth, clientHeight } = map;
	if (!clientWidth) return; // not in view
	const { screens, bounds } = layout;
	// Fit all screens, with room to drag. Not while a finger is down, or they'd move under it.
	if (!drag && !held && screens.length) {
		const { x, y, width, height } = bounds;
		const fit = Math.min(clientWidth / width, clientHeight / height);
		zoom = { scale: Math.min(fit * 0.85, maxScale), x: x + width / 2, y: y + height / 2 };
	}
	const position = (element: HTMLElement, x: number, y: number) => {
		element.style.left = `${clientWidth / 2 + (x - zoom.x) * zoom.scale}px`;
		element.style.top = `${clientHeight / 2 + (y - zoom.y) * zoom.scale}px`;
	};
	for (const [id, box] of boxes) {
		if (screens.some((screen) => screen.id === id)) continue;
		box.remove();
		boxes.delete(id);
	}
	screens.forEach(({ id, group, scale, x, y, width, height }, index) => {
		let box = boxes.get(id);
		if (!box) {
			map.append(screenTemplate.content.cloneNode(true));
			box = map.lastElementChild as HTMLElement;
			box.dataset.id = id;
			boxes.set(id, box);
		}
		// Its elements stay the same, as a button can be held down meanwhile.
		box.querySelector(".index")!.textContent = String(index + 1);
		const label = box.querySelector<HTMLElement>(".name")!;
		label.hidden = !group || scaling;
		label.textContent = group ?? "";
		const percentage = box.querySelector<HTMLElement>(".percentage")!;
		percentage.hidden = !scaling;
		percentage.textContent = `${Math.round(scale * 100)}%`;
		for (const button of box.querySelectorAll<HTMLElement>("button")) {
			button.hidden = !scaling;
			const change = button.dataset.direction === "1" ? "larger" : "smaller";
			button.setAttribute("aria-label", `Make everything on screen ${index + 1} ${change}`);
		}
		box.style.setProperty("--group", group ? colorOf(group) : "");
		box.className = "screen";
		box.classList.toggle("grouped", group !== undefined);
		box.classList.toggle("chosen", editing !== null && group === editing);
		// Not while editing, or it would look chosen.
		box.classList.toggle("own", !editing && id === ownId());
		box.style.width = `${width * zoom.scale}px`;
		box.style.height = `${height * zoom.scale}px`;
		position(box, x, y);
	});
}

map.addEventListener("pointerdown", (event) => {
	const box = event.target as HTMLElement;
	const id = box.dataset.id;
	const screen = findScreen(id);
	if (editing || scaling || drag || !id || !screen) return;
	box.setPointerCapture(event.pointerId);
	const { x, y } = screen;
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
map.addEventListener("click", (event) => {
	const screen = findScreen((event.target as HTMLElement).dataset.id);
	if (editing && screen) setGroup(screen.id, screen.group === editing ? null : editing);
});

// The plus and minus buttons. Holding one down keeps going.
const holdDelay = 400; // ms
const holdInterval = 80; // ms
let held: number | undefined; // the timer, while a button is down

function release() {
	clearTimeout(held);
	held = undefined;
}

function pressScale(target: EventTarget | null) {
	const button = (target as HTMLElement).closest<HTMLElement>("button[data-direction]");
	const id = button?.closest<HTMLElement>(".screen")?.dataset.id;
	if (!button || !id) return;
	const change = () => changeScale(id, button.dataset.direction === "1" ? 1 : -1);
	const repeat = () => {
		change();
		held = window.setTimeout(repeat, holdInterval);
	};
	release();
	change();
	return repeat;
}

map.addEventListener("pointerdown", (event) => {
	if (event.button !== 0) return;
	const repeat = pressScale(event.target);
	if (repeat) held = window.setTimeout(repeat, holdDelay);
});
map.addEventListener("click", (event) => {
	if (event.detail === 0) pressScale(event.target); // with the keyboard, as there's no pointerdown then
});
for (const event of ["pointerup", "pointercancel"]) {
	document.addEventListener(event, () => {
		if (held === undefined) return;
		release();
		drawLayout();
	});
}

find("#adjust-scale").addEventListener("click", () => setScaling(!scaling));
find("#add-group").addEventListener("click", () => {
	addGroup().then(editGroup).catch(console.warn); // an empty group is of no use, so choose its screens right away
});
find("#arrange-open").addEventListener("click", () => setArranging(true));
find("#arrange-done").addEventListener("click", () => setArranging(false));
window.addEventListener("resize", drawLayout);

onChange((change) => {
	if (change !== "layout") return;
	// The finger is ahead of the server.
	const dragged = findScreen(drag?.id);
	if (drag && dragged) Object.assign(dragged, { x: drag.x, y: drag.y });
	drawGroups();
	drawLayout();
});
