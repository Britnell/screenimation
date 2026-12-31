// Saves drawings as images in the web app's folder of templates.
import { readdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const greys = [0, 128, 255, 64, 191]; // of each shade. loadTemplate in the web app turns them back into shades
const maxSize = 256;

type Pixels = { id?: unknown; width: number; height: number; shades: number[] };

function isPixels(value: any): value is Pixels {
  const isSize = (size: unknown) => Number.isInteger(size) && (size as number) > 0 && (size as number) <= maxSize;
  return (
    isSize(value?.width) &&
    isSize(value.height) &&
    Array.isArray(value.shades) &&
    value.shades.length === value.width * value.height &&
    value.shades.every((shade: unknown) => Number.isInteger(shade) && greys[shade as number] !== undefined)
  );
}

function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

function toPng({ width, height, shades }: Pixels) {
  const header = Buffer.alloc(13); // the zeros at the end mean greyscale, with the standard compression
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per pixel
  const rows = Buffer.alloc((width + 1) * height); // every row starts with a zero, for no filter
  shades.forEach((shade, i) => (rows[i + Math.floor(i / width) + 1] = greys[shade]));
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Overwrites the image that the drawing came from, or else uses the first free name: px1, px2 and so on. Returns the name.
export function saveImage(value: unknown, overwrite: boolean, folder: URL): string {
  if (!isPixels(value)) throw new Error("not a drawing");
  const png = toPng(value);
  if (overwrite) {
    const file = `${value.id}.png`;
    if (!readdirSync(folder).includes(file)) throw new Error(`there's no ${file}`); // so it can't write anywhere else
    writeFileSync(new URL(encodeURIComponent(file), folder), png);
    return String(value.id);
  }
  for (let number = 1; ; number++) {
    try {
      writeFileSync(new URL(`px${number}.png`, folder), png, { flag: "wx" });
      return `px${number}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
