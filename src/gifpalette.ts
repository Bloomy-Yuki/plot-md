// Mapping GIF frames onto one shared palette, with ordered dithering.
//
// One palette for the whole animation keeps colors steady from frame to frame (a palette
// per frame makes gradients shimmer). Ordered (Bayer) dithering hides the steps between
// palette colors in smooth gradients; unlike error diffusion its pattern is fixed per
// pixel, so it does not crawl between frames and compresses better.

// 8×8 Bayer matrix, values 0..63.
const BAYER8 = [
	0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3,
	35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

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
 * `dither` is the amplitude of the ordered-dither offset in 0..255 units (0 = none).
 * `cache` (from paletteCache) remembers nearest colors between frames.
 */
export function mapToPalette(
	rgba: ArrayLike<number>,
	width: number,
	height: number,
	palette: number[][],
	dither: number,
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
	const out = new Uint8Array(width * height);
	const offsets = new Float32Array(64);
	for (let i = 0; i < 64; i++) offsets[i] = ((BAYER8[i] + 0.5) / 64 - 0.5) * dither;
	for (let y = 0, p = 0, q = 0; y < height; y++) {
		const row = (y & 7) << 3;
		for (let x = 0; x < width; x++, p += 4, q++) {
			const r0 = rgba[p];
			const g0 = rgba[p + 1];
			const b0 = rgba[p + 2];
			// Colors the palette already holds (background, axes, solid text) stay undithered,
			// so flat areas stay clean; only in-between colors (gradients) get the pattern.
			const plain = nearest(r0, g0, b0);
			if (dither === 0 || weighted(pr[plain] - r0, pg[plain] - g0, pb[plain] - b0) <= EXACT) {
				out[q] = plain;
				continue;
			}
			const d = offsets[row | (x & 7)];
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

/** Squared color distance, weighted toward green, which the eye resolves best. */
function weighted(dr: number, dg: number, db: number): number {
	return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
}

/** Up to about 2 levels per channel off still counts as "the palette has this color". */
const EXACT = 9 * 4 * 3;

/** Empty nearest-color cache for mapToPalette (one per palette). */
export function paletteCache(): Int16Array {
	return new Int16Array(1 << 18).fill(-1);
}

function clamp255(v: number): number {
	return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
