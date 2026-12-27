// The package has no types of its own. Only the parts that are used here.
declare module "wavefunctioncollapse" {
	class OverlappingModel {
		constructor(
			data: Uint8ClampedArray,
			dataWidth: number,
			dataHeight: number,
			n: number,
			width: number,
			height: number,
			periodicInput: boolean,
			periodicOutput: boolean,
			symmetry: number,
		);
		iterate(iterations: number): boolean; // false if it got stuck
		isGenerationComplete(): boolean;
		graphics(): Uint8Array; // RGBA

		// Internal, but needed to continue an existing picture.
		patterns: number[][]; // the colours of each patch, row by row, as an index into colors
		colors: number[][]; // RGBA
		initialize(): void; // once, before anything below
		clear(): void;
		ban(cell: number, pattern: number): void; // only once for each pair
		propagate(): void; // after banning
	}
	const wfc: { OverlappingModel: typeof OverlappingModel };
	export default wfc;
}
