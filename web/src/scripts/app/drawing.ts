// A small pixel drawing in five shades. The hue slider decides which colours they are.
import { shadeOf, toCss } from "../color";

// The shade of each pixel, row by row: 0 is dark, 1 is the hue itself and 2 is bright.
// 3 is even darker and 4 even brighter. Those came later, and saved drawings still have the first three.
// The id of a template is its file name in public/wfc, without .png.
export type Drawing = { id: string; name: string; width: number; height: number; shades: number[] };

// The CSS colour of each shade.
export function shadeColors(hue: number) {
	const darkest = { ...shadeOf(hue, 0), brightness: 0.45 };
	const brightest = shadeOf(hue, 1);
	brightest.saturation *= 0.65;
	return [shadeOf(hue, 0.1), shadeOf(hue, 0.5), shadeOf(hue, 0.9), darkest, brightest].map((color) => toCss(color));
}

// A dark square to draw on.
export function newDrawing(name: string): Drawing {
	const size = 16;
	const id = `user-${Date.now()}-${Math.random().toString(36).slice(2)}`; // unique across devices
	return { id, name, width: size, height: size, shades: new Array(size * size).fill(0) };
}

// Keeps the top left corner. Cuts off what doesn't fit, and new space is dark.
export function resizeDrawing(drawing: Drawing, width: number, height: number): Drawing {
	const shades = Array.from({ length: width * height }, (_, i) => {
		const x = i % width;
		const y = Math.floor(i / width);
		return x < drawing.width && y < drawing.height ? drawing.shades[y * drawing.width + x] : 0;
	});
	return { ...drawing, width, height, shades };
}

// Black becomes dark, grey the hue itself and white bright. The two greys in between are the darkest and brightest shade,
// as server/images.ts saves them.
export async function loadTemplate(id: string): Promise<Drawing> {
	const image = new Image();
	image.src = `/wfc/${id}.png?${Date.now()}`; // or the browser may show the old one after overwriting it
	await image.decode();
	const canvas = document.createElement("canvas");
	const width = (canvas.width = image.naturalWidth);
	const height = (canvas.height = image.naturalHeight);
	const context = canvas.getContext("2d")!;
	context.fillStyle = "white"; // for the transparent parts
	context.fillRect(0, 0, width, height);
	context.drawImage(image, 0, 0);
	const { data } = context.getImageData(0, 0, width, height);
	const shades = Array.from({ length: width * height }, (_, i) => {
		const lightness = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3 / 255;
		// Browsers can change colours a little, against tracking.
		if (Math.abs(lightness * 255 - 64) < 4) return 3;
		if (Math.abs(lightness * 255 - 191) < 4) return 4;
		return Math.round(lightness * 2); // the closest of the other three
	});
	return { id, name: id, width, height, shades };
}
