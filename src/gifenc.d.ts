// Minimal types for gifenc (https://github.com/mattdesl/gifenc), which ships none.
declare module "gifenc" {
	export type Palette = number[][];
	export interface GifEncoderInstance {
		writeFrame(
			index: Uint8Array,
			width: number,
			height: number,
			opts?: {
				palette?: Palette;
				delay?: number;
				repeat?: number;
				first?: boolean;
				transparent?: boolean;
				transparentIndex?: number;
				dispose?: number;
				colorDepth?: number;
			}
		): void;
		writeHeader(): void;
		finish(): void;
		reset(): void;
		bytes(): Uint8Array;
		bytesView(): Uint8Array;
		readonly stream: { writeBytesView(data: Uint8Array): void };
	}
	export function GIFEncoder(opts?: { auto?: boolean; initialCapacity?: number }): GifEncoderInstance;
	export function quantize(
		rgba: Uint8Array | Uint8ClampedArray,
		maxColors: number,
		opts?: { format?: "rgb565" | "rgb444" | "rgba4444"; oneBitAlpha?: boolean | number }
	): Palette;
	export function applyPalette(
		rgba: Uint8Array | Uint8ClampedArray,
		palette: Palette,
		format?: "rgb565" | "rgb444" | "rgba4444"
	): Uint8Array;
}
