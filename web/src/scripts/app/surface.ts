// An image the size of the screen, for patterns that draw with the normal canvas functions instead of Paper.js
// shapes. That's faster with many shapes. Coordinates are still those of the shared canvas.
import paper from "paper";
import type { Box } from "./canvas";

const maxPixelRatio = 2; // sharper than this is hardly visible, but slow on old phones

export function createSurface() {
	const raster = new paper.Raster(new paper.Size(1, 1));
	return {
		items: raster,
		// Call this first in every draw. Clears the image. Also set background.fillColor in every draw, because
		// Paper.js only shows a new frame if one of its own items has changed.
		begin(view: Box): CanvasRenderingContext2D {
			// With the scale of this screen, so the image always has as many pixels as it takes up on screen.
			const ratio = Math.min(paper.view.pixelRatio, maxPixelRatio) * paper.view.zoom;
			const width = Math.round(view.width * ratio);
			const height = Math.round(view.height * ratio);
			if (raster.width !== width || raster.height !== height) raster.size = new paper.Size(width, height);
			raster.matrix = new paper.Matrix(
				1 / ratio,
				0,
				0,
				1 / ratio,
				view.x + view.width / 2,
				view.y + view.height / 2,
			);
			const context = raster.context;
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, width, height);
			context.setTransform(ratio, 0, 0, ratio, -view.x * ratio, -view.y * ratio);
			return context;
		},
	};
}
