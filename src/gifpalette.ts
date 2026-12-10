// Mapping GIF frames onto one shared palette, with random-noise dithering, and writing
// only what changed between frames.
//
// One palette for the whole animation keeps colors steady from frame to frame (a palette
// per frame makes gradients shimmer). Gradients get a fine random grain instead of bands.
// The grain is a fixed pattern per pixel (not new noise every frame): it does not crawl,
// and pixels whose color did not change keep the same palette index, so deltaIndices can
// mark them "unchanged" (transparent), which compresses to almost nothing.

const NOISE_SIZE = 256;
let noiseTile: Float32Array | null = null;

/**
 * NOISE_SIZE² offsets in [-1, 1] with a triangular distribution (the sum of two uniform
 * values), from a fixed seed so every export looks the same. Triangular noise spread over
 * two palette steps makes the average color of an area exact, without visible patterns.
 */
function noise(): Float32Array {
	if (noiseTile) return noiseTile;
	let s = 0x2f6b9d1;
	const rand = () => {
		// mulberry32
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const tile = new Float32Array(NOISE_SIZE * NOISE_SIZE);
	for (let i = 0; i < tile.length; i++) tile[i] = rand() + rand() - 1;
	noiseTile = tile;
	return tile;
}

/**
 * Evenly spread pixels from several frames (RGBA), as one RGBA buffer of about
 * `maxPixels` pixels, for building a palette shared by all frames.
 */
export function samplePixels(frames: ArrayLike<number>[], maxPixels = 400_000): Uint8Array {
	const total = frames.reduce((n, f) => n + f.length / 4, 0);
	const stride = Math.max(1, Math.floor(total / maxPixels));
	const out = new Uint8Array(4 * Math.ceil(total / stride) + 4);
	let o = 0;
	let k = 0;
	for (const f of frames) {
		for (let p = 0; p < f.length; p += 4, k++) {
			if (k % stride !== 0) continue;
			out[o] = f[p];
			out[o + 1] = f[p + 1];
			out[o + 2] = f[p + 2];
			out[o + 3] = 255;
			o += 4;
		}
	}
	return out.subarray(0, o);
}

/**
 * Maps every pixel of an opaque RGBA frame to the index of the nearest palette color.
 * `grain` is the noise amplitude in 0..255 units (0 = no dithering). Colors the palette
 * already holds (background, axes, solid text) get no grain, so flat areas stay clean.
 * `grainShift` makes each grain 2^grainShift pixels square: bigger grains repeat along
 * rows, which GIF's LZW compression stores much more compactly than per-pixel noise.
 * `cache` (from paletteCache) remembers nearest colors between frames.
 */
export function mapToPalette(
	rgba: ArrayLike<number>,
	width: number,
	height: number,
	palette: number[][],
	grain: number,
	cache: Int16Array = paletteCache(),
	grainShift = 0
): Uint8Array {
	const n = palette.length;
	const pr = new Int32Array(n);
	const pg = new Int32Array(n);
	const pb = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		pr[i] = palette[i][0];
		pg[i] = palette[i][1];
		pb[i] = palette[i][2];
	}
	const tile = noise();
	const out = new Uint8Array(width * height);
	for (let y = 0, p = 0, q = 0; y < height; y++) {
		const row = ((y >> grainShift) % NOISE_SIZE) * NOISE_SIZE;
		for (let x = 0; x < width; x++, p += 4, q++) {
			const r0 = rgba[p];
			const g0 = rgba[p + 1];
			const b0 = rgba[p + 2];
			const plain = nearest(r0, g0, b0);
			if (grain === 0 || weighted(pr[plain] - r0, pg[plain] - g0, pb[plain] - b0) <= EXACT) {
				out[q] = plain;
				continue;
			}
			// Same offset on all three channels: grain in brightness, no colored speckles.
			const d = tile[row + ((x >> grainShift) % NOISE_SIZE)] * grain;
			out[q] = nearest(clamp255(r0 + d), clamp255(g0 + d), clamp255(b0 + d));
		}
	}
	return out;

	function nearest(r: number, g: number, b: number): number {
		// 6 bits per channel: fine enough that the cache adds no visible banding.
		const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
		let best = cache[key];
		if (best >= 0) return best;
		// Nearest palette color to the center of this cache cell.
		const cr = (r & ~3) + 2;
		const cg = (g & ~3) + 2;
		const cb = (b & ~3) + 2;
		let bestD = Infinity;
		best = 0;
		for (let i = 0; i < n; i++) {
			const dist = weighted(pr[i] - cr, pg[i] - cg, pb[i] - cb);
			if (dist < bestD) {
				bestD = dist;
				best = i;
			}
		}
		cache[key] = best;
		return best;
	}
}

/**
 * The frame as a delta against what is on screen: pixels with the same index as `shown`
 * become `transparentIndex` (GIF keeps the previous pixel there). Returns a new array.
 */
export function deltaIndices(index: Uint8Array, shown: Uint8Array, transparentIndex: number): Uint8Array {
	const out = new Uint8Array(index.length);
	for (let q = 0; q < index.length; q++) out[q] = index[q] === shown[q] ? transparentIndex : index[q];
	return out;
}

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Smallest rectangle holding every pixel whose index differs from `shown`, or null. */
export function changedRect(index: Uint8Array, shown: Uint8Array, width: number, height: number): Rect | null {
	let x0 = width;
	let x1 = -1;
	let y0 = height;
	let y1 = -1;
	for (let y = 0, q = 0; y < height; y++) {
		let first = -1;
		let last = -1;
		for (let x = 0; x < width; x++, q++) {
			if (index[q] !== shown[q]) {
				if (first < 0) first = x;
				last = x;
			}
		}
		if (first < 0) continue;
		if (y < y0) y0 = y;
		y1 = y;
		if (first < x0) x0 = first;
		if (last > x1) x1 = last;
	}
	if (x1 < 0) return null;
	return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** The pixels of `rect` from a width-wide index image, row by row. */
export function cropIndices(index: Uint8Array, width: number, rect: Rect): Uint8Array {
	const out = new Uint8Array(rect.width * rect.height);
	for (let y = 0; y < rect.height; y++) {
		const from = (rect.y + y) * width + rect.x;
		out.set(index.subarray(from, from + rect.width), y * rect.width);
	}
	return out;
}

/** Number of bits per palette index for a palette of n colors (1..8, as GIF needs). */
export function colorDepthFor(n: number): number {
	let bits = 1;
	while (1 << bits < n) bits++;
	return bits;
}

/** The part of gifenc's encoder that GifWriter uses. */
export interface GifEncoderLike {
	writeHeader(): void;
	writeFrame(
		index: Uint8Array,
		width: number,
		height: number,
		opts: {
			first?: boolean;
			palette?: number[][];
			repeat?: number;
			delay?: number;
			dispose?: number;
			colorDepth?: number;
			transparent?: boolean;
			transparentIndex?: number;
		}
	): void;
	reset(): void;
	finish(): void;
	bytes(): Uint8Array;
	bytesView(): Uint8Array;
	readonly stream: { writeBytesView(data: Uint8Array): void };
}

/**
 * Assembles a looping GIF from full frames of palette indices, keeping it small:
 * - frames after the first cover only the rectangle that changed;
 * - inside it, a frame is stored whole or as a delta (unchanged pixels transparent),
 *   whichever compresses smaller;
 * - a frame identical to the one before just lengthens that one's delay;
 * - indices use as few bits as the palette needs.
 * `make(auto)` creates a gifenc encoder (GIFEncoder({ auto })).
 */
export class GifWriter {
	private readonly width: number;
	private readonly height: number;
	private readonly out: GifEncoderLike;
	private readonly scratchWhole: GifEncoderLike;
	private readonly scratchDelta: GifEncoderLike;
	private readonly palette: number[][];
	private readonly depth: number;
	/** Palette index for "unchanged" (transparent); never used by a color. */
	private readonly unchanged: number;
	private readonly shown: Uint8Array;
	private readonly frameDelay: number;
	/** Encoded bytes of the last frame, held back until its delay is known. */
	private pending: { bytes: Uint8Array; gce: number; delay: number } | null = null;

	constructor(
		make: (auto: boolean) => GifEncoderLike,
		width: number,
		height: number,
		colors: number[][],
		fps: number
	) {
		this.width = width;
		this.height = height;
		if (colors.length > 255) throw new Error("at most 255 colors (one index stays transparent)");
		this.depth = colorDepthFor(colors.length + 1);
		const size = 1 << this.depth;
		this.unchanged = size - 1;
		this.palette = colors.concat(Array.from({ length: size - colors.length }, () => [0, 0, 0]));
		// GIF delays are in hundredths of a second.
		this.frameDelay = Math.max(2, Math.round(100 / fps));
		this.shown = new Uint8Array(width * height);
		this.out = make(false);
		this.out.writeHeader();
		this.scratchWhole = make(false);
		this.scratchDelta = make(false);
	}

	add(index: Uint8Array): void {
		const { width, height } = this;
		if (!this.pending) {
			// First frame: also writes the screen size, the global palette and the loop flag.
			this.scratchWhole.reset();
			this.scratchWhole.writeFrame(index, width, height, {
				first: true,
				palette: this.palette,
				repeat: 0,
				delay: 0,
				dispose: 1,
				colorDepth: this.depth,
			});
			const bytes = this.scratchWhole.bytes();
			// Its graphic control block follows the screen descriptor (7 bytes), the palette
			// and the loop block.
			this.pending = { bytes, gce: findGce(bytes, 7 + 3 * this.palette.length), delay: this.frameDelay };
			this.shown.set(index);
			return;
		}
		const rect = changedRect(index, this.shown, width, height);
		if (!rect) {
			this.pending.delay += this.frameDelay;
			return;
		}
		const common = { delay: 0, dispose: 1, colorDepth: this.depth };
		this.scratchWhole.reset();
		this.scratchWhole.writeFrame(cropIndices(index, width, rect), rect.width, rect.height, common);
		this.scratchDelta.reset();
		this.scratchDelta.writeFrame(
			cropIndices(deltaIndices(index, this.shown, this.unchanged), width, rect),
			rect.width,
			rect.height,
			{ ...common, transparent: true, transparentIndex: this.unchanged }
		);
		const whole = this.scratchWhole.bytesView();
		const delta = this.scratchDelta.bytesView();
		const bytes = (delta.length < whole.length ? delta : whole).slice();
		// gifenc always places frames at (0, 0); move this one to its rectangle.
		bytes[9] = rect.x & 255;
		bytes[10] = rect.x >> 8;
		bytes[11] = rect.y & 255;
		bytes[12] = rect.y >> 8;
		this.flush();
		this.pending = { bytes, gce: 0, delay: this.frameDelay };
		this.shown.set(index);
	}

	finish(): Uint8Array {
		this.flush();
		this.out.finish();
		return this.out.bytes();
	}

	private flush() {
		const p = this.pending;
		if (!p) return;
		const delay = Math.min(65535, p.delay);
		p.bytes[p.gce + 4] = delay & 255;
		p.bytes[p.gce + 5] = delay >> 8;
		this.out.stream.writeBytesView(p.bytes);
		this.pending = null;
	}
}

/** Offset of the first graphic control extension (21 F9 04) at or after `from`. */
function findGce(bytes: Uint8Array, from: number): number {
	for (let i = from; i + 2 < bytes.length; i++) {
		if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) return i;
	}
	throw new Error("GIF frame without a graphic control block");
}

/** Empty nearest-color cache for mapToPalette (one per palette). */
export function paletteCache(): Int16Array {
	return new Int16Array(1 << 18).fill(-1);
}

/** Squared color distance, weighted toward green, which the eye resolves best. */
function weighted(dr: number, dg: number, db: number): number {
	return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
}

/**
 * Up to 1 level per channel off counts as "the palette has this color": flat colors
 * (background, axes, solid text) are averaged into the palette exactly, while gradient
 * shades almost never land on a palette color.
 */
const EXACT = 9;

function clamp255(v: number): number {
	return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
