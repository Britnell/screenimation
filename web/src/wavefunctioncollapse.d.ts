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
	}
	const wfc: { OverlappingModel: typeof OverlappingModel };
	export default wfc;
}
