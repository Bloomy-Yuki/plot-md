import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
	changedRect,
	colorDepthFor,
	cropIndices,
	deltaIndices,
	GifWriter,
	mapToPalette,
	paletteCache,
	samplePixels,
} from "../src/gifpalette.ts";

const require = createRequire(import.meta.url);
const { GIFEncoder } = require("gifenc");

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

/** Frames of a GIF: position, size, delay (1/100 s), transparency; checks the block structure. */
function gifFrames(b: Uint8Array) {
	assert.equal(new TextDecoder().decode(b.subarray(0, 6)), "GIF89a");
	let p = 13;
	if (b[10] & 0x80) p += 3 * (2 << (b[10] & 7));
	const frames: Array<{ x: number; y: number; w: number; h: number; delay: number; transparent: boolean }> = [];
	let delay = 0;
	let transparent = false;
	const skipSubBlocks = () => {
		while (b[p] !== 0) p += b[p] + 1;
		p++;
	};
	for (;;) {
		const t = b[p++];
		if (t === 0x3b) break;
		if (t === 0x21) {
			const label = b[p++];
			if (label === 0xf9) {
				transparent = (b[p + 1] & 1) === 1;
				delay = b[p + 2] | (b[p + 3] << 8);
			}
			skipSubBlocks();
		} else if (t === 0x2c) {
			const u16 = (o: number) => b[p + o] | (b[p + o + 1] << 8);
			frames.push({ x: u16(0), y: u16(2), w: u16(4), h: u16(6), delay, transparent });
			const packed = b[p + 8];
			p += 9;
			if (packed & 0x80) p += 3 * (2 << (packed & 7));
			p++; // LZW minimum code size
			skipSubBlocks();
		} else throw new Error(`unexpected block 0x${t.toString(16)} at ${p - 1}`);
	}
	assert.equal(p, b.length, "nothing after the trailer");
	return frames;
}

test("GifWriter merges repeated frames, crops to changes, and keeps the timing", () => {
	const w = 40;
	const h = 30;
	const colors = [
		[255, 255, 255],
		[200, 0, 0],
		[0, 0, 200],
	];
	const blank = new Uint8Array(w * h);
	const withBox = (x0: number, color: number) => {
		const f = blank.slice();
		for (let y = 10; y < 15; y++) for (let x = x0; x < x0 + 4; x++) f[y * w + x] = color;
		return f;
	};
	const writer = new GifWriter((auto: boolean) => GIFEncoder({ auto }), w, h, colors, 20);
	const sequence = [blank, blank, withBox(5, 1), withBox(5, 1), withBox(5, 1), withBox(20, 2)];
	for (const f of sequence) writer.add(f);
	const frames = gifFrames(writer.finish());
	assert.equal(frames.length, 3);
	assert.deepEqual(frames.map((f) => f.delay), [10, 15, 5], "repeats lengthen the delay; 5 cs per frame at 20 fps");
	assert.deepEqual([frames[0].x, frames[0].y, frames[0].w, frames[0].h], [0, 0, w, h]);
	assert.deepEqual([frames[1].x, frames[1].y, frames[1].w, frames[1].h], [5, 10, 4, 5]);
	// The box moves: the changed area spans its old and new place.
	assert.deepEqual([frames[2].x, frames[2].y, frames[2].w, frames[2].h], [5, 10, 19, 5]);
});

test("helpers: changed rectangle, crop, color depth", () => {
	const shown = new Uint8Array(12);
	const next = shown.slice();
	next[5] = 1; // (1, 1) in a 4×3 image
	next[11] = 2; // (3, 2)
	assert.deepEqual(changedRect(next, shown, 4, 3), { x: 1, y: 1, width: 3, height: 2 });
	assert.equal(changedRect(shown, shown, 4, 3), null);
	assert.deepEqual(Array.from(cropIndices(next, 4, { x: 1, y: 1, width: 3, height: 2 })), [1, 0, 0, 0, 0, 2]);
	assert.deepEqual([2, 3, 4, 5, 129, 256].map(colorDepthFor), [1, 2, 2, 3, 8, 8]);
});
