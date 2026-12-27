// The drawings for wave and quilt: the templates, the user's own ones, and the buttons to edit them.
import { drawing, hue, onChange, shareDrawing } from "../canvas";
import { loadTemplate, newDrawing, shadeColors, type Drawing } from "../drawing";
import { openEditor } from "../editor";
import { deleteDrawing, listDrawings, loadDrawing, saveDrawing } from "../storage";
import { find } from "./dom";
import { onTint } from "./tint";

const list = find("#drawings");
const newButton = find("#new-drawing");
const resetButton = find("#reset-drawing");
const deleteButton = find("#delete-drawing");
const templates: string[] = JSON.parse(find("#pattern-options").dataset.templates!);
const isTemplate = (id: string) => templates.includes(id);

const warn = (error: unknown) => console.warn("can't show the drawings", error);
const isVisible = () => list.offsetParent !== null;

let shown: Drawing[] = [];
const buttons = new Map<string, HTMLButtonElement>();
let outdated = true; // whether the list may have changed since it was last shown

// Call this when the drawings come into view.
export function showDrawings() {
	if (outdated)
		update().catch((error) => {
			outdated = true; // tries again next time
			warn(error);
		});
	else colorThumbnails();
}

async function update() {
	outdated = false;
	const saved = await listDrawings();
	const own = saved.filter((item) => !isTemplate(item.id));
	// It can also come from another device, and then it isn't saved on this one.
	if (drawing && !isTemplate(drawing.id) && !own.some((item) => item.id === drawing!.id)) own.push(drawing);
	const all = [...(await Promise.all(templates.map(loadDrawing))), ...own];
	// The current one can be a different version than the one on this device.
	shown = all.map((item) => (item.id === drawing?.id ? drawing : item));

	for (const [id, button] of buttons) {
		if (shown.some((item) => item.id === id)) continue;
		button.remove();
		buttons.delete(id);
	}
	for (const item of shown) {
		if (!buttons.has(item.id)) buttons.set(item.id, createButton(item));
		const button = buttons.get(item.id)!;
		const isCurrent = item.id === drawing?.id;
		const name = isTemplate(item.id) ? `example ${templates.indexOf(item.id) + 1}` : item.name;
		button.setAttribute("aria-pressed", String(isCurrent));
		button.setAttribute("aria-label", isCurrent ? `Edit ${name}` : `Use ${name}`);
		list.append(button); // also puts them in order
	}
	list.append(newButton);
	colorThumbnails(true);

	const isSaved = saved.some((item) => item.id === drawing?.id);
	resetButton.hidden = !drawing || !isSaved || !isTemplate(drawing.id);
	deleteButton.hidden = !drawing || !isSaved || isTemplate(drawing.id);
}

// The first tap shows the drawing on all screens, the next one opens it in the editor.
function createButton({ id }: Drawing) {
	const button = document.createElement("button");
	button.append(document.createElement("canvas"));
	button.addEventListener("click", () => {
		const chosen = shown.find((item) => item.id === id);
		if (!chosen) return;
		if (id === drawing?.id) edit(chosen);
		else shareDrawing(chosen);
	});
	return button;
}

let shownHue: number | null = null;
function colorThumbnails(force = false) {
	const rounded = Math.round(hue);
	if ((rounded === shownHue && !force) || !isVisible()) return;
	shownHue = rounded;
	const colors = shadeColors(rounded);
	for (const { id, width, height, shades } of shown) {
		const canvas = buttons.get(id)!.querySelector("canvas")!;
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d")!;
		shades.forEach((shade, i) => {
			context.fillStyle = colors[shade];
			context.fillRect(i % width, Math.floor(i / width), 1, 1);
		});
	}
}

function edit(original: Drawing) {
	openEditor(original, hue, async (edited) => {
		await saveDrawing(edited).catch((error) => console.warn("can't save the drawing", error));
		shareDrawing(edited);
	});
}

newButton.addEventListener("click", () => {
	// One more than the highest, as earlier ones can be deleted.
	const numbers = shown.map(({ name }) => Number(name.replace("Drawing ", ""))).filter(Number.isFinite);
	edit(newDrawing(`Drawing ${Math.max(0, ...numbers) + 1}`));
});
resetButton.addEventListener("click", async () => {
	if (!drawing) return;
	const { id } = drawing;
	await deleteDrawing(id);
	shareDrawing(await loadTemplate(id));
});

// Deleting takes a second tap.
let confirmTimer: number | undefined;
function askToDelete(asking: boolean) {
	clearTimeout(confirmTimer);
	deleteButton.classList.toggle("asking", asking);
	deleteButton.textContent = asking ? "Tap again to delete" : "Delete";
	if (asking) confirmTimer = window.setTimeout(() => askToDelete(false), 4000);
}
deleteButton.addEventListener("click", async () => {
	if (!deleteButton.classList.contains("asking")) return askToDelete(true);
	askToDelete(false);
	if (!drawing) return;
	await deleteDrawing(drawing.id);
	shareDrawing(await loadDrawing(templates[0]));
});

onTint(() => colorThumbnails());
onChange((change) => {
	if (change !== "drawing") return;
	outdated = true;
	askToDelete(false);
	if (isVisible()) showDrawings();
});
