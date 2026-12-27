// Keeps drawings in this browser's IndexedDB: the user's own ones, and their versions of the templates.
import { openDB, type DBSchema } from "idb";
import type { Drawing } from "./drawing";

interface Schema extends DBSchema {
	drawings: { key: string; value: Drawing };
}

const database = openDB<Schema>("screenimation", 1, {
	upgrade: (db) => {
		db.createObjectStore("drawings", { keyPath: "id" });
	},
});

// Replaces the saved drawing with the same id, if there is one.
export async function saveDrawing(drawing: Drawing) {
	await (await database).put("drawings", drawing);
}

export async function getDrawing(id: string): Promise<Drawing | undefined> {
	return (await database).get("drawings", id);
}

export async function listDrawings(): Promise<Drawing[]> {
	return (await database).getAll("drawings");
}

export async function deleteDrawing(id: string) {
	await (await database).delete("drawings", id);
}
