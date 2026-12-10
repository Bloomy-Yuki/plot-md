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
 * `cache` (from paletteCache) remembers nearest colors between frames.
 */
export function mapToPalette(
	rgba: ArrayLike<number>,
	width: number,
	height: number,
	palette: number[][],
	grain: number,
	cache: Int16Array = paletteCache()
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
		const row = (y % NOISE_SIZE) * NOISE_SIZE;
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
			const d = tile[row + (x % NOISE_SIZE)] * grain;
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
