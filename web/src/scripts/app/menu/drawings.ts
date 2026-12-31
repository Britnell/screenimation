// The drawings for wavefunction and tile: the templates, the user's own ones, and the buttons to edit them.
import { drawing, hue, onChange, saveImage, shareDrawing } from "../canvas";
import { loadTemplate, newDrawing, shadeColors, type Drawing } from "../drawing";
import { isSame, openEditor } from "../editor";
import { deleteDrawing, listDrawings, loadDrawing, saveDrawing } from "../storage";
import { find } from "./dom";
import { onTint } from "./tint";

const list = find("#drawings");
const newButton = find("#new-drawing");
const templates: string[] = JSON.parse(find("#drawing-tools").dataset.templates!);
const isTemplate = (id: string) => templates.includes(id);

const warn = (error: unknown) => console.warn("can't show the drawings", error);
const isVisible = () => list.offsetParent !== null;

let shown: Drawing[] = [];
let savedIds: string[] = []; // on this device. Only edited templates are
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
	savedIds = saved.map((item) => item.id);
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
}

// The first tap shows the drawing on all screens, the next one opens it in the editor.
function createButton({ id }: Drawing) {
	const button = document.createElement("button");
	button.append(document.createElement("canvas"));
	button.addEventListener("click", () => {
		const chosen = shown.find((item) => item.id === id);
		if (!chosen) return;
		if (id === drawing?.id) edit(chosen).catch(warn);
		else shareDrawing(chosen);
	});
	return button;
}

let shownHue: number | null = null;
function colorThumbnails(force = false) {
	const rounded = Math.round(hue);
	if (force) shownHue = null; // also if they aren't in view now, so they're drawn once they are
	if (rounded === shownHue || !isVisible()) return;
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

async function edit(original: Drawing) {
	const { id } = original;
	const image = isTemplate(id) ? await loadTemplate(id) : undefined;
	const save = async (edited: Drawing) => {
		await saveDrawing(edited).catch((error) => console.warn("can't save the drawing", error));
		shareDrawing(edited);
	};
	// Overwrites the image of a template. Your own drawing becomes a new template.
	const saveAsImage = async (edited: Drawing) => {
		const savedId = await saveImage(edited, isTemplate(id));
		const saved = { ...edited, id: savedId, name: savedId };
		// The web server can take a moment to notice the file. The copy in this browser is only deleted once the image is
		// there and has the same pixels.
		for (let tries = 0; tries < 10; tries++) {
			const loaded = await loadTemplate(savedId).catch(() => null);
			if (loaded && isSame(loaded, saved)) {
				if (!isTemplate(savedId)) templates.push(savedId);
				await deleteDrawing(id).catch(warn);
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 300));
		}
		shareDrawing(saved);
	};
	// A template goes back to its original, and your own drawing makes way for the first template.
	const remove = async () => {
		await deleteDrawing(id);
		outdated = true;
		if (id === drawing?.id) shareDrawing(await loadDrawing(isTemplate(id) ? id : templates[0]));
		else showDrawings(); // another device has chosen a different one in the meantime
	};
	const label = isTemplate(id) ? "Use original" : "Delete drawing";
	openEditor(original, hue, save, saveAsImage, savedIds.includes(id) ? { label, remove } : undefined, image);
}

newButton.addEventListener("click", () => {
	// One more than the highest, as earlier ones can be deleted.
	const numbers = shown.map(({ name }) => Number(name.replace("Drawing ", ""))).filter(Number.isFinite);
	edit(newDrawing(`Drawing ${Math.max(0, ...numbers) + 1}`)).catch(warn);
});
onTint(() => colorThumbnails());
onChange((change) => {
	if (change !== "drawing") return;
	outdated = true;
	if (isVisible()) showDrawings();
});
