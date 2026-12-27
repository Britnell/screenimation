import { readFileSync, renameSync, writeFileSync } from "node:fs";

const writeDelay = 500; // dragging a slider changes things many times per second (ms)

// Keeps one value in a JSON file, so it survives a restart.
export function createStore(file: URL) {
  let timer: NodeJS.Timeout | undefined;
  let latest: unknown;

  function write() {
    timer = undefined;
    // Renaming replaces the file at once, so it can't be left half written.
    const temporary = new URL(`${file.href}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify(latest));
      renameSync(temporary, file);
    } catch (error) {
      console.warn("can't save the state", error);
    }
  }

  return {
    // Whatever is in the file, or null if it's missing or broken.
    load(): unknown {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return null;
      }
    },
    save(value: unknown) {
      latest = value;
      timer ??= setTimeout(write, writeDelay);
    },
  };
}
