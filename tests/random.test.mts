import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
	blockRandom,
	blockSeed,
	frameSeed,
	parseSeedOption,
	usesRandom,
	usesRandomStream,
} from "../src/random.ts";
import { nativeReal } from "../src/fastfn.ts";
import { rewriteSeries } from "../src/series.ts";

const require = createRequire(import.meta.url);
const { parse } = require("mathjs");

const frame = (seed: number, sliders: Record<string, number> = {}) =>
	blockRandom(blockSeed(seed), frameSeed(blockSeed(seed), sliders));

test("the stream of a frame is the same every time; other frames and seeds differ", () => {
	const draw = (seed: number, sliders: Record<string, number>) => {
		const r = frame(seed, sliders);
		return [r.random(), r.random(), r.randn(), r.randomInt(10)];
	};
	assert.deepEqual(draw(1, { n: 3 }), draw(1, { n: 3 }));
	assert.notDeepEqual(draw(1, { n: 3 }), draw(1, { n: 4 }));
	assert.notDeepEqual(draw(1, { n: 3 }), draw(2, { n: 3 }));
	// Slider order doesn't matter, names do.
	assert.deepEqual(draw(1, { a: 1, b: 2 }), draw(1, { b: 2, a: 1 }));
	assert.notDeepEqual(draw(1, { a: 1, b: 2 }), draw(1, { a: 2, b: 1 }));
});

test("random, randomInt and randn have mathjs' signatures and the right ranges", () => {
	const r = frame(5);
	for (let i = 0; i < 2000; i++) {
		const u = r.random();
		assert.ok(u >= 0 && u < 1);
		const m = r.random(3);
		assert.ok(m >= 0 && m < 3);
		const ab = r.random(-2, 5);
		assert.ok(ab >= -2 && ab < 5);
		const k = r.randomInt(1, 7);
		assert.ok(Number.isInteger(k) && k >= 1 && k <= 6);
		const j = r.randomInt(4);
		assert.ok(Number.isInteger(j) && j >= 0 && j <= 3);
		assert.ok(Number.isFinite(r.randn()));
	}
	assert.throws(() => r.random(1, 2, 3), /random\(\), random\(max\) or random\(min, max\)/);
	assert.throws(() => r.randomInt(), /randomInt\(max\)/);
	assert.throws(() => r.randn(1), /randn\(\) or randn\(mean, sd\)/);
	assert.throws(() => r.random("a"), /real numbers/);
});

test("uniform and normal values have the right mean and variance", () => {
	const r = frame(11);
	const n = 50000;
	const stats = (f: () => number) => {
		let s = 0;
		let s2 = 0;
		for (let i = 0; i < n; i++) {
			const v = f();
			s += v;
			s2 += v * v;
		}
		return { mean: s / n, variance: s2 / n - (s / n) ** 2 };
	};
	const u = stats(() => r.random());
	assert.ok(Math.abs(u.mean - 0.5) < 0.01 && Math.abs(u.variance - 1 / 12) < 0.003, JSON.stringify(u));
	const z = stats(() => r.randn(2, 3));
	assert.ok(Math.abs(z.mean - 2) < 0.06 && Math.abs(z.variance - 9) < 0.3, JSON.stringify(z));
	let k = 0;
	const g = stats(() => r.gnoise(k++));
	assert.ok(Math.abs(g.mean) < 0.03 && Math.abs(g.variance - 1) < 0.04, JSON.stringify(g));
	let j = 0;
	const w = stats(() => r.noise(j++));
	assert.ok(Math.abs(w.mean - 0.5) < 0.01 && Math.abs(w.variance - 1 / 12) < 0.003, JSON.stringify(w));
});

test("noise and gnoise depend only on the seed and their arguments", () => {
	const a = frame(3, { n: 0 });
	const b = frame(3, { n: 9 });
	a.random(); // drawing from the stream doesn't change them
	assert.equal(a.noise(17), b.noise(17));
	assert.equal(a.gnoise(17, 2), b.gnoise(17, 2));
	assert.notEqual(a.noise(17), a.noise(18));
	assert.notEqual(a.noise(1, 2), a.noise(2, 1));
	assert.notEqual(a.noise(17), frame(4).noise(17));
	assert.equal(a.noise(0), a.noise(-0));
	assert.ok(Number.isNaN(a.noise(NaN)));
	assert.throws(() => a.noise(), /noise needs at least one argument/);
});

test("seed: lines and formulas that use random numbers", () => {
	assert.equal(parseSeedOption("seed: 42"), 42);
	assert.equal(parseSeedOption("Seed:-3.5"), -3.5);
	assert.equal(parseSeedOption("title: seed: 4"), null);
	assert.throws(() => parseSeedOption("seed: abc"), /seed: 42/);
	assert.throws(() => parseSeedOption("seed:"), /seed: 42/);
	assert.ok(usesRandom("y = 2 random()") && usesRandom("noise (n)") && usesRandom("gnoise(n, 2)"));
	assert.ok(!usesRandom("y = randomness(x)") && !usesRandom("y = x") && !usesRandom("a.random()"));
	assert.ok(usesRandomStream("randn() + x") && !usesRandomStream("noise(n)"));
});

test("native evaluation draws every random() anew: no sharing, hoisting or frame values", () => {
	const r = frame(8);
	const native = (expr: string, block: Record<string, unknown> = {}) => {
		const fn = nativeReal(parse(rewriteSeries(expr)), { ...r, ...block });
		assert.ok(fn, `${expr} is evaluated natively`);
		return fn as (s: Record<string, unknown>) => number;
	};
	// Two equal calls are two numbers.
	const diff = native("random() - random() + 0 x");
	assert.ok([1, 2, 3].some((x) => diff({ x }) !== 0));
	// A term without the index is still drawn for every term: the sum of 400 uniforms is near 200.
	const sum = native("sum(random(), k: 1..400) + 0 x");
	const s = sum({ x: 0 });
	assert.ok(Math.abs(s - 200) < 30, String(s));
	// A product with a parameter (a slider) is not one value for the whole frame.
	const scaled = native("a random() + 0 x", { a: 2 });
	assert.notEqual(scaled({ x: 0 }), scaled({ x: 0 }));
	// noise is a plain function of its arguments.
	const fixed = native("noise(3) + 0 x");
	assert.equal(fixed({ x: 0 }), r.noise(3));
});
