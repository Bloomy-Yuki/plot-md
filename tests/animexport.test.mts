import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sweepValues } from "../src/params.ts";

const require = createRequire(import.meta.url);
const { applyPalette, GIFEncoder, quantize } = require("gifenc");

test("sweepValues: one loop from min up to, not including, max", () => {
	const v = sweepValues({ min: 0, max: 1, step: 0.001, duration: 1, bounce: false }, 10);
	assert.equal(v.length, 10);
	assert.equal(v[0], 0);
	assert.equal(v[9], 0.9);
	for (let i = 1; i < v.length; i++) assert.ok(v[i] > v[i - 1]);
});

test("sweepValues: bounce goes up to max and back, without repeating the start", () => {
	const v = sweepValues({ min: -2, max: 2, step: 0.01, duration: 0.5, bounce: true }, 8);
	assert.equal(v.length, 8);
	assert.deepEqual(v, [-2, -1, 0, 1, 2, 1, 0, -1]);
});

test("sweepValues: snaps to the slider step and stays in range", () => {
	const v = sweepValues({ min: 1, max: 6, step: 1, duration: 2, bounce: false }, 10);
	assert.equal(v.length, 20);
	for (const x of v) {
		assert.ok(Number.isInteger(x) && x >= 1 && x <= 6, String(x));
	}
	assert.deepEqual([...new Set(v)], [1, 2, 3, 4, 5, 6]);
	// A very short duration still gives at least two frames.
	assert.equal(sweepValues({ min: 0, max: 1, step: 0.1, duration: 0.01, bounce: false }, 20).length, 2);
});

test("gifenc writes a valid looping GIF", () => {
	const w = 4;
	const h = 2;
	const gif = GIFEncoder();
	for (let f = 0; f < 3; f++) {
		const rgba = new Uint8Array(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37 + f * 80) % 256));
		const palette = quantize(rgba, 256);
		gif.writeFrame(applyPalette(rgba, palette), w, h, { palette, delay: 50, repeat: 0 });
	}
	gif.finish();
	const bytes = gif.bytes();
	assert.equal(new TextDecoder().decode(bytes.subarray(0, 6)), "GIF89a");
	assert.equal(bytes[6] | (bytes[7] << 8), w);
	assert.equal(bytes[8] | (bytes[9] << 8), h);
	assert.ok(new TextDecoder().decode(bytes).includes("NETSCAPE2.0"), "loops");
	assert.equal(bytes[bytes.length - 1], 0x3b);
});
