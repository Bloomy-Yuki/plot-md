import { test } from "node:test";
import assert from "node:assert/strict";
import { deltaIndices, mapToPalette, paletteCache, samplePixels } from "../src/gifpalette.ts";

const solid = (w: number, h: number, rgb: number[]) => {
	const d = new Uint8Array(w * h * 4);
	for (let i = 0; i < w * h; i++) d.set([...rgb, 255], 4 * i);
	return d;
};

test("colors in the palette map to themselves, without grain", () => {
	const palette = [
		[255, 255, 255],
		[250, 250, 250],
		[51, 51, 51],
		[68, 1, 84],
	];
	for (const [i, rgb] of palette.entries()) {
		const idx = mapToPalette(solid(16, 16, rgb), 16, 16, palette, 10);
		assert.ok(idx.every((v) => v === i), `color ${i}`);
	}
});

test("grain between two palette colors averages to the true color", () => {
	const palette = [
		[0, 0, 0],
		[40, 40, 40],
	];
	for (const v of [10, 20, 30]) {
		const idx = mapToPalette(solid(64, 64, [v, v, v]), 64, 64, palette, 40, paletteCache());
		const mean = idx.reduce((s, i) => s + palette[i][0], 0) / idx.length;
		assert.ok(Math.abs(mean - v) <= 3, `level ${v}: mean ${mean}`);
		// Without dither every pixel takes the single nearest color.
		const plain = mapToPalette(solid(8, 8, [v, v, v]), 8, 8, palette, 0, paletteCache());
		assert.equal(new Set(plain).size, 1);
	}
});

test("samplePixels takes evenly spread opaque pixels from all frames", () => {
	const a = solid(100, 100, [1, 2, 3]);
	const b = solid(100, 100, [4, 5, 6]);
	const s = samplePixels([a, b], 5000);
	assert.equal(s.length / 4, 5000);
	let fromA = 0;
	for (let p = 0; p < s.length; p += 4) if (s[p] === 1) fromA++;
	assert.equal(fromA, 2500);
	assert.equal(s[3], 255);
});

test("the grain is the same every frame, so unchanged pixels stay identical", () => {
	const palette = [
		[0, 0, 0],
		[40, 40, 40],
	];
	const frame = solid(300, 20, [17, 17, 17]);
	const a = mapToPalette(frame, 300, 20, palette, 12, paletteCache());
	const b = mapToPalette(frame, 300, 20, palette, 12, paletteCache());
	assert.deepEqual(a, b);
	assert.equal(new Set(a).size, 2, "grainy, not flat");
});

test("deltaIndices marks unchanged pixels transparent", () => {
	const shown = Uint8Array.from([1, 2, 3, 4]);
	const next = Uint8Array.from([1, 5, 3, 6]);
	assert.deepEqual(Array.from(deltaIndices(next, shown, 255)), [255, 5, 255, 6]);
	assert.deepEqual(Array.from(next), [1, 5, 3, 6], "input untouched");
});
