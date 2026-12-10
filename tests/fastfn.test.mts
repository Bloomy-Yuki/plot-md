import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { NATIVE_FALLBACK, nativeReal } from "../src/fastfn.ts";
import { colorAt, COLORMAPS, colormapLut, heatRange, isColormapName, robustRange, viridis } from "../src/colormap.ts";

const require = createRequire(import.meta.url);
const { parse } = require("mathjs");

/** safeEval's contract: a finite number, or null for anything else (errors, complex, ±∞, NaN). */
function mathjsValue(expr: string, scope: Record<string, unknown>): number | null {
	try {
		const v = parse(expr).compile().evaluate({ ...scope });
		return typeof v === "number" && Number.isFinite(v) ? v : null;
	} catch {
		return null;
	}
}

function nativeValue(fn: (s: Record<string, unknown>) => number, scope: Record<string, unknown>): number | null {
	const v = fn(scope);
	return Number.isFinite(v) ? v : null;
}

const SUPPORTED = [
	"sin(x) cos(y)",
	"sin(3x) cos(3y)",
	"x^2 + y^2 - 4",
	"-x^2 + 2 x y - y^3",
	"exp(-(x^2 + y^2)) * a",
	"sqrt(x) + log(y)",
	"log(x, 2) + log10(abs(y)) + log2(abs(x))",
	"x^y",
	"(-2)^x",
	"x^(1/3)",
	"atan2(y, x) + hypot(x, y)",
	"min(x, y) + max(x, y, 1)",
	"floor(x) + ceil(y) + round(x y) + fix(x - y)",
	"mod(floor(x) + floor(y), 2)",
	"x % 2 + y % 0",
	"tan(x) + sec(y) + csc(x) + cot(y)",
	"asin(x) + acos(y) + atan(x / y)",
	"sinh(x) - cosh(y) + tanh(x y) + asinh(x) + acosh(y) + atanh(x / 4)",
	"cbrt(x) + sign(y) + square(x) + cube(y) + expm1(x) + log1p(y)",
	"pi x + e y + tau - phi",
	"1 / (x - y)",
	"a sin(b x + y) / (1 + x^2)",
];

test("native evaluation matches mathjs on a grid of points", () => {
	const block = { a: 1.7, b: -0.4 };
	for (const expr of SUPPORTED) {
		const fn = nativeReal(parse(expr), block);
		assert.ok(fn, `should translate ${expr}`);
		for (let i = 0; i < 21; i++) {
			for (let j = 0; j < 21; j++) {
				const x = -5 + i * 0.5 + 0.013;
				const y = -5 + j * 0.5 - 0.007;
				const scope = { x, y };
				const want = mathjsValue(expr, { ...block, ...scope });
				const got = nativeValue(fn, scope);
				if (want === null || got === null) {
					assert.equal(got, want, `${expr} at (${x}, ${y})`);
				} else {
					assert.ok(Math.abs(got - want) <= 1e-12 * Math.max(1, Math.abs(want)), `${expr} at (${x}, ${y}): ${got} vs ${want}`);
				}
			}
		}
	}
});

test("integer points and exact ties match mathjs (rounding rules)", () => {
	for (const expr of ["floor(x)", "ceil(x)", "round(x)", "fix(x)", "mod(x, 3)", "x % -2", "floor(x / 0.1)"]) {
		const fn = nativeReal(parse(expr), {});
		assert.ok(fn);
		for (const x of [-2.5, -2, -1.5, -0.5, 0, 0.5, 1.5, 2.5, 0.3, 0.7, 3, 2.9999999999999996]) {
			assert.equal(nativeValue(fn, { x }), mathjsValue(expr, { x }), `${expr} at ${x}`);
		}
	}
});

test("unsupported formulas are left to mathjs", () => {
	for (const expr of ["x > 0", "x == y ? 1 : 0", "gamma(x)", "erf(x)", "f(x)", "x!", "[x, y]", "2 i x", "5 cm", "true + x"]) {
		const node = parse(expr);
		const fn = nativeReal(node, { f: (t: number) => t }, (name) => name === "erf");
		if (!fn) continue;
		// Translated, but must then refuse at run time instead of answering differently.
		assert.throws(() => fn({ x: 1, y: 2 }), (e: unknown) => e === NATIVE_FALLBACK, expr);
	}
	// A builtin name redefined by the block stays with mathjs.
	assert.equal(nativeReal(parse("sin(x)"), { sin: (t: number) => t }), null);
	assert.equal(nativeReal(parse("erf(x)"), {}, (name) => name === "erf"), null);
});

test("non-number variables fall back to mathjs at run time", () => {
	const fn = nativeReal(parse("x + k"), { k: 2 });
	assert.ok(fn);
	assert.equal(fn({ x: 1 }), 3);
	assert.throws(() => fn({ x: { re: 1, im: 2 } }), (e: unknown) => e === NATIVE_FALLBACK);
	assert.throws(() => nativeReal(parse("x + q"), {})!({ x: 1 }), (e: unknown) => e === NATIVE_FALLBACK);
	// Block values are read at call time, so slider changes are seen.
	const block: Record<string, unknown> = { k: 2 };
	const g = nativeReal(parse("k x"), block)!;
	block.k = 5;
	assert.equal(g({ x: 2 }), 10);
	// Call-scope values win over block values, like in mathjs.
	assert.equal(g({ x: 2, k: 1 }), 2);
});

test("robustRange equals the sorted 2nd and 98th percentiles", () => {
	let seed = 7;
	const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
	const cases: number[][] = [
		Array.from({ length: 5000 }, () => rand() * 100 - 50),
		Array.from({ length: 3001 }, (_, i) => i), // sorted
		Array.from({ length: 3001 }, (_, i) => -i), // reversed
		Array.from({ length: 2000 }, () => Math.floor(rand() * 4)), // many ties
		Array.from({ length: 999 }, (_, i) => (i % 7 === 0 ? NaN : i % 11 === 0 ? Infinity : Math.sin(i))),
		[3],
		[2, 2, 2],
	];
	for (const values of cases) {
		const finite = values.filter((v) => Number.isFinite(v)).sort((p, q) => p - q);
		const lo = finite[Math.floor(finite.length * 0.02)];
		const hi = finite[Math.min(finite.length - 1, Math.ceil(finite.length * 0.98))];
		const want = hi > lo ? [lo, hi] : [lo - 1, lo + 1];
		assert.deepEqual(robustRange(Float64Array.from(values)), want);
	}
	assert.equal(robustRange([NaN, Infinity]), null);
});

test("colormap lookup tables match the colormaps", () => {
	const lut = colormapLut(COLORMAPS.viridis);
	assert.equal(lut.length, 1024 * 3);
	for (const i of [0, 1, 300, 511, 1023]) {
		assert.deepEqual(Array.from(lut.subarray(3 * i, 3 * i + 3)), viridis(i / 1023));
	}
	const custom = colormapLut([[0, 0, 255], [255, 255, 255], [255, 0, 0]]);
	assert.deepEqual(Array.from(custom.subarray(0, 3)), [0, 0, 255]);
	assert.deepEqual(Array.from(custom.subarray(3 * 1023)), [255, 0, 0]);
	assert.deepEqual(colorAt([[0, 0, 255], [255, 255, 255], [255, 0, 0]], 0.5), [255, 255, 255]);
	for (const name of ["viridis", "plasma", "magma", "inferno", "cividis", "turbo", "coolwarm", "grayscale"]) {
		assert.ok(isColormapName(name), name);
	}
	assert.equal(isColormapName("red"), false);
	assert.equal(isColormapName("constructor"), false);
});

test("heatRange: fixed ends, data ends, and mixtures", () => {
	const values = Float64Array.from({ length: 1001 }, (_, i) => i / 10); // 0 .. 100
	assert.deepEqual(heatRange(values, {}), [2, 98.1]);
	assert.deepEqual(heatRange(values, { full: true }), [0, 100]);
	assert.deepEqual(heatRange(values, { lo: -1, hi: 1 }), [-1, 1]);
	assert.deepEqual(heatRange(values, { lo: 50 }), [50, 98.1]);
	assert.deepEqual(heatRange(values, { hi: 50, full: true }), [0, 50]);
	// A fixed end beyond all the data still gives a usable scale.
	assert.deepEqual(heatRange(values, { lo: 200 }), [200, 201]);
	assert.deepEqual(heatRange(values, { hi: -5 }), [-6, -5]);
	// Nothing finite: no image, unless both ends are fixed.
	assert.equal(heatRange([NaN], {}), null);
	assert.deepEqual(heatRange([NaN], { lo: 0, hi: 1 }), [0, 1]);
});
