// Colormaps and value ranges for heatmaps.

export type RGB = [number, number, number];

/** Robust value range (2nd–98th percentile) for color scales. */
export function robustRange(values: ArrayLike<number>): [number, number] | null {
	// Finite values into a typed array, then two selections: linear time instead of a sort.
	const finite = new Float64Array(values.length);
	let n = 0;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (Number.isFinite(v)) finite[n++] = v;
	}
	if (n === 0) return null;
	const a = finite.subarray(0, n);
	const iLo = Math.floor(n * 0.02);
	const iHi = Math.min(n - 1, Math.ceil(n * 0.98));
	const lo = select(a, iLo, 0, n - 1);
	// After selecting iLo, everything above it is ≥ lo, so search only there.
	const hi = select(a, iHi, iLo, n - 1);
	return hi > lo ? [lo, hi] : [lo - 1, lo + 1];
}

/** k-th smallest of a[left..right] (Hoare's quickselect, median-of-three); reorders a. */
function select(a: Float64Array, k: number, left: number, right: number): number {
	while (right > left) {
		const mid = (left + right) >> 1;
		// Median of three as pivot, which keeps sorted and constant inputs fast.
		let p = a[mid];
		const l = a[left];
		const r = a[right];
		if ((l <= p && p <= r) || (r <= p && p <= l)) {
			// p is the median
		} else if ((p <= l && l <= r) || (r <= l && l <= p)) p = l;
		else p = r;
		let i = left;
		let j = right;
		while (i <= j) {
			while (a[i] < p) i++;
			while (a[j] > p) j--;
			if (i <= j) {
				const t = a[i];
				a[i] = a[j];
				a[j] = t;
				i++;
				j--;
			}
		}
		if (k <= j) right = j;
		else if (k >= i) left = i;
		else return a[k];
	}
	return a[k];
}

// Viridis, sampled at 9 stops (matplotlib's colormap).
export const VIRIDIS: Array<[number, number, number]> = [
	[68, 1, 84],
	[71, 44, 122],
	[59, 81, 139],
	[44, 113, 142],
	[33, 144, 141],
	[39, 173, 129],
	[92, 200, 99],
	[170, 220, 50],
	[253, 231, 37],
];

/** Viridis color for t in [0, 1] (clamped). */
export function viridis(t: number): [number, number, number] {
	const x = (t >= 0 ? Math.min(1, t) : 0) * (VIRIDIS.length - 1); // NaN → the low end
	const i = Math.min(VIRIDIS.length - 2, Math.floor(x));
	const f = x - i;
	const a = VIRIDIS[i];
	const b = VIRIDIS[i + 1];
	return [
		Math.round(a[0] + f * (b[0] - a[0])),
		Math.round(a[1] + f * (b[1] - a[1])),
		Math.round(a[2] + f * (b[2] - a[2])),
	];
}

/** Named colormaps, low value first. Sampled at 17 stops from matplotlib (viridis: 9). */
export const COLORMAPS: Record<string, RGB[]> = {
	viridis: VIRIDIS,
	plasma: [[13, 8, 135], [49, 5, 151], [76, 2, 161], [102, 0, 167], [126, 3, 168], [149, 17, 161], [170, 35, 149], [188, 53, 135], [204, 71, 120], [218, 90, 106], [230, 108, 92], [240, 128, 78], [248, 149, 64], [253, 172, 51], [253, 197, 39], [248, 223, 37], [240, 249, 33]],
	magma: [[0, 0, 4], [10, 8, 34], [29, 17, 71], [54, 16, 107], [81, 18, 124], [106, 28, 129], [131, 38, 129], [156, 46, 127], [183, 55, 121], [208, 65, 111], [231, 82, 99], [245, 107, 92], [252, 137, 97], [254, 167, 114], [254, 196, 136], [253, 226, 163], [252, 253, 191]],
	inferno: [[0, 0, 4], [11, 7, 36], [33, 12, 74], [61, 9, 101], [87, 16, 110], [113, 25, 110], [138, 34, 106], [163, 44, 97], [188, 55, 84], [210, 70, 68], [228, 90, 49], [241, 115, 29], [249, 142, 9], [252, 172, 17], [249, 203, 53], [242, 234, 105], [252, 255, 164]],
	cividis: [[0, 34, 78], [0, 46, 106], [26, 56, 111], [50, 67, 109], [67, 78, 108], [83, 90, 109], [97, 101, 111], [111, 112, 115], [125, 124, 120], [140, 136, 120], [155, 148, 118], [171, 160, 114], [188, 174, 108], [205, 187, 99], [222, 201, 88], [240, 216, 70], [254, 232, 56]],
	turbo: [[48, 18, 59], [64, 64, 162], [70, 107, 227], [66, 148, 255], [40, 188, 235], [24, 221, 194], [50, 242, 152], [109, 254, 98], [164, 252, 60], [205, 236, 52], [238, 207, 58], [253, 172, 52], [251, 126, 33], [235, 80, 14], [208, 47, 5], [169, 22, 1], [122, 4, 3]],
	coolwarm: [[59, 76, 192], [78, 104, 216], [98, 130, 234], [119, 154, 247], [141, 176, 254], [163, 194, 254], [185, 208, 249], [204, 217, 237], [221, 220, 220], [236, 211, 197], [245, 196, 172], [247, 176, 147], [244, 152, 122], [235, 125, 98], [221, 95, 75], [202, 59, 55], [180, 4, 38]],
	grayscale: [[0, 0, 0], [255, 255, 255]],
};

export const COLORMAP_NAMES: readonly string[] = Object.keys(COLORMAPS);

export function isColormapName(name: string): boolean {
	return Object.getOwnPropertyDescriptor(COLORMAPS, name) !== undefined;
}

/** Color at t in [0, 1] (clamped) of a colormap given by evenly spaced stops. */
export function colorAt(stops: readonly RGB[], t: number): RGB {
	if (stops.length === 1) return [...stops[0]];
	const x = (t >= 0 ? Math.min(1, t) : 0) * (stops.length - 1); // NaN → the low end
	const i = Math.min(stops.length - 2, Math.floor(x));
	const f = x - i;
	const a = stops[i];
	const b = stops[i + 1];
	return [
		Math.round(a[0] + f * (b[0] - a[0])),
		Math.round(a[1] + f * (b[1] - a[1])),
		Math.round(a[2] + f * (b[2] - a[2])),
	];
}

export const LUT_SIZE = 1024;
const lutCache = new Map<string, Uint8Array>();

/** colorAt(stops, i / 1023) for i = 0..1023, as packed RGB bytes. */
export function colormapLut(stops: readonly RGB[]): Uint8Array {
	const key = stops.map((s) => s.join(",")).join(";");
	const cached = lutCache.get(key);
	if (cached) return cached;
	const table = new Uint8Array(LUT_SIZE * 3);
	for (let i = 0; i < LUT_SIZE; i++) table.set(colorAt(stops, i / (LUT_SIZE - 1)), 3 * i);
	if (lutCache.size > 32) lutCache.clear();
	lutCache.set(key, table);
	return table;
}

/** How a heatmap maps values to colors. */
export interface HeatColoring {
	stops: RGB[];
	/** Fixed ends of the color scale; an undefined end is chosen from the data. */
	lo?: number;
	hi?: number;
	/** Data-chosen ends use the minimum and maximum instead of the 2nd/98th percentile. */
	full?: boolean;
}

/** Ends of the color scale for these values, or null if there is nothing finite to show. */
export function heatRange(values: ArrayLike<number>, coloring: Pick<HeatColoring, "lo" | "hi" | "full">): [number, number] | null {
	const { lo, hi } = coloring;
	if (lo !== undefined && hi !== undefined) return hi > lo ? [lo, hi] : [hi, lo];
	const data = coloring.full ? minMax(values) : robustRange(values);
	if (!data) return null;
	if (lo === undefined && hi === undefined) return data;
	// One fixed end: the other comes from the data, unless the data lies beyond the fixed end.
	if (lo !== undefined) return data[1] > lo ? [lo, data[1]] : [lo, lo + 1];
	const top = hi as number;
	return data[0] < top ? [data[0], top] : [top - 1, top];
}

function minMax(values: ArrayLike<number>): [number, number] | null {
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < values.length; i++) {
		const v = values[i];
		if (!Number.isFinite(v)) continue;
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	if (lo > hi) return null;
	return hi > lo ? [lo, hi] : [lo - 1, lo + 1];
}
