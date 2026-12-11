import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { NATIVE_FALLBACK, nativeReal, POINT_FALLBACK } from "../src/fastfn.ts";
import { compileWithSeries, rewriteSeries, SERIES_SCOPE } from "../src/series.ts";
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
	for (const expr of ["x > 0", "x == y", "f(x)", "[x, y]", "2 i x", "5 cm", "true + x", "re(x)"]) {
		const node = parse(expr);
		const fn = nativeReal(node, { f: (t: number) => t }, { functions: { erf: (t: number) => t } });
		if (!fn) continue;
		if (expr === "f(x)") continue; // a block function: called natively (tested below)
		// Translated, but must then refuse at run time instead of answering differently.
		assert.throws(() => fn({ x: 1, y: 2 }), (e: unknown) => e === NATIVE_FALLBACK, expr);
	}
	// A comparison as the whole formula is true/false in mathjs, not a number to plot.
	assert.equal(nativeReal(parse("x > 0"), {}), null);
	assert.equal(nativeReal(parse("x < y < 2"), {}), null);
});

/** safeEval with both fallbacks: native, mathjs for single points, or mathjs throughout. */
function evalLikePlugin(fn: ((s: Record<string, unknown>) => number) | null, expr: string, scope: Record<string, unknown>, block: Record<string, unknown> = {}): number | null {
	if (fn) {
		try {
			const v = fn(scope);
			return Number.isFinite(v) ? v : null;
		} catch (err) {
			if (err !== POINT_FALLBACK && err !== NATIVE_FALLBACK) return null;
		}
	}
	return mathjsValue(expr, { ...block, ...scope });
}

const CONDITIONAL = [
	"x > 0 ? x : -x",
	"x < y ? sin(x) : cos(y)",
	"(x > 0) * 2 + (y <= 1)",
	"x == 0.5 ? 1 : 2",
	"x != y ? 1 : 0",
	"-1 < x < 1 ? 1 : 0",
	"x >= 0 and y >= 0 ? 1 : 0",
	"x > 0 or y > 0 ? 1 : 0",
	"not (x > 0) ? 1 : 0",
	"x > 0 xor y > 0 ? 1 : 0",
	"x ? 1 : 2",
	"gamma(x)",
	"abs(sqrt(x))",
	"abs(log(x)) + abs(x^0.5)",
	"hypot(sqrt(x), 1)",
	"sqrt(x) > 1 ? 1 : 0",
	"abs(asin(x)) + abs(acosh(x))",
	"abs(log(x, 2))",
];

test("comparisons, conditionals and complex detours match mathjs", () => {
	for (const expr of CONDITIONAL) {
		const fn = nativeReal(parse(expr), {});
		assert.ok(fn, `should translate ${expr}`);
		for (let i = 0; i < 21; i++) {
			for (let j = 0; j < 21; j++) {
				const x = -5 + i * 0.5;
				const y = -5 + j * 0.5 + 0.25;
				const want = mathjsValue(expr, { x, y });
				const got = evalLikePlugin(fn, expr, { x, y });
				if (want === null || got === null) assert.equal(got, want, `${expr} at (${x}, ${y})`);
				else assert.ok(Math.abs(got - want) <= 1e-12 * Math.max(1, Math.abs(want)), `${expr} at (${x}, ${y}): ${got} vs ${want}`);
			}
		}
	}
	// mathjs compares with a relative tolerance of 1e-12.
	const eq = nativeReal(parse("x == 0.3 ? 1 : 0"), {})!;
	assert.equal(eq({ x: 0.1 + 0.2 }), 1);
	const lt = nativeReal(parse("x < 0.3 ? 1 : 0"), {})!;
	assert.equal(lt({ x: 0.3 - 1e-17 }), 0);
});

test("block functions and plugin functions are called natively", () => {
	const block: Record<string, unknown> = { g: (t: number) => t * t, k: 3 };
	const fn = nativeReal(parse("g(x) + k g(2)"), block)!;
	assert.ok(fn);
	assert.equal(fn({ x: 3 }), 9 + 12);
	// A function defined later in the block is found when called.
	const later = nativeReal(parse("h(x) + 1"), block)!;
	assert.ok(later);
	block.h = (t: number) => 10 * t;
	assert.equal(later({ x: 2 }), 21);
	// A result that is not a plain number: mathjs for this point.
	block.c = () => ({ re: 1, im: 1 });
	assert.throws(() => nativeReal(parse("c(x)"), block)!({ x: 1 }), (e: unknown) => e === POINT_FALLBACK);
	// Plugin functions.
	const lag = nativeReal(parse("laguerre(2, x) + 1"), {}, { functions: { laguerre: (n: number, t: number) => n * t } })!;
	assert.equal(lag({ x: 4 }), 9);
	// The block wins over plugin functions and built-ins.
	assert.equal(nativeReal(parse("sin(x)"), { sin: (t: number) => t + 100 })!({ x: 1 }), 101);
});

test("repeated subexpressions are computed once per evaluation", () => {
	let calls = 0;
	const block = { slow: (t: number) => (calls++, t + 1) };
	const fn = nativeReal(parse("slow(x)^2 + sin(slow(x)) + (slow(x))"), block)!;
	const want = (x: number) => (x + 1) ** 2 + Math.sin(x + 1) + (x + 1);
	assert.equal(fn({ x: 2 }), want(2));
	assert.equal(calls, 1);
	assert.equal(fn({ x: 5 }), want(5), "a new evaluation computes them again");
	assert.equal(calls, 2);
	// Sensitive and plain uses of the same subtree are kept apart.
	const mixed = nativeReal(parse("abs(sqrt(x)) + sqrt(x)"), {})!;
	assert.throws(() => mixed({ x: -4 }), (e: unknown) => e === POINT_FALLBACK);
	assert.equal(mixed({ x: 4 }), 4);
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

test("factorial: native values are mathjs' values", () => {
	const native = nativeReal(parse("x! + factorial(x + 1)"), {})!;
	const compiled = parse("x! + factorial(x + 1)").compile();
	for (const x of [0, 1, 2, 5, 20, 25, 169, 170, 171, 0.5, 3.25]) {
		assert.equal(native({ x }), compiled.evaluate({ x }), `x = ${x}`);
	}
	// Negative values: the same error as in mathjs.
	assert.throws(() => native({ x: -1 }), /non-negative/);
	assert.throws(() => compiled.evaluate({ x: -1 }), /non-negative/);
});

test("cells: parameters read directly, with arithmetic on them matching mathjs", () => {
	const formulas = [
		"n - 1", "1 - n", "2 u", "u 2", "u v", "u + v", "u - v", "u + 1", "1 + u", "u^2", "u^3", "u^v",
		"n == 0 ? 1 : 2", "u > 2 ? 1 : 0", "u >= 0.5 and v < 1 ? u : v", "n == 0 or u^2 + v^2 > 4 ? n : u", "u * (v + 1)", "(v + 1) * u",
		"(v + 1) + u", "u + (v + 1)", "(v + 1) - u", "u - (v + 1)", "u^2 - v^2 + a", "2 u v + b",
		"sum(k u, k: 1..3)", "sum(k^2 + k, k: 1..n)", "prod(k - u, k: 1..3)", "sqrt(u) + v / n",
	];
	const cells = new Map([["n", { v: 0 }], ["u", { v: 0 }], ["v", { v: 0 }]]);
	const block = { a: -0.75, b: 0.1, u: 100 }; // the cell hides the block's u
	for (const text of formulas) {
		const expr = rewriteSeries(text);
		const fn = nativeReal(parse(expr), block, { cells });
		assert.ok(fn, expr);
		for (const n of [0, 1, 3]) {
			for (const u of [-1.5, 0, 0.5, 2.25]) {
				for (const v of [-2, 0.3, 1]) {
					cells.get("n")!.v = n;
					cells.get("u")!.v = u;
					cells.get("v")!.v = v;
					let got: number | null;
					try {
						got = nativeValue(fn, {});
					} catch {
						got = null;
					}
					let want: number | null;
					try {
						const w = compileWithSeries(parse(expr)).evaluate({ ...SERIES_SCOPE, ...block, n, u, v });
						want = typeof w === "number" && Number.isFinite(w) ? w : null;
					} catch {
						want = null;
					}
					assert.equal(got, want, `${text} at n=${n}, u=${u}, v=${v}`);
				}
			}
		}
	}
});

test("tail calls hand back their arguments instead of calling", () => {
	const node = parse("n == 0 or u > 4 ? n : f(n - 1, u^2 + 1)");
	const tails = new Set<unknown>();
	node.traverse((m: { type: string; fn?: { name?: string } }) => {
		if (m.type === "FunctionNode" && m.fn?.name === "f") tails.add(m);
	});
	const state: { args: unknown[] | null } = { args: null };
	const cells = new Map([["n", { v: 5 }], ["u", { v: 1 }]]);
	const called: unknown[] = [];
	const fn = nativeReal(node, { f: (...a: unknown[]) => called.push(a) }, { cells, tail: { nodes: tails, state } })!;
	assert.ok(fn);
	assert.equal(fn({}), 0);
	assert.deepEqual(state.args, [4, 2]);
	assert.equal(called.length, 0, "the function itself is not called");
	state.args = null;
	cells.get("u")!.v = 5; // u > 4: the formula's value, no next step
	assert.equal(fn({}), 5);
	assert.equal(state.args, null);
});

test("parts that depend only on sliders are computed once per frame", () => {
	let calls = 0;
	const g = (v: number) => {
		calls++;
		return v * v + 1;
	};
	const block: Record<string, unknown> = { a: 2, b: 0.5, g };
	const expr = "x + g(a) * 3 + sin(pi a) * cos(b y) + exp(-(a - b)^2) y";
	const fn = nativeReal(parse(expr), block)!;
	assert.ok(fn);
	// mathjs gets an uncounted copy of g.
	const check = (scope: Record<string, number>) =>
		assert.equal(nativeValue(fn, scope), mathjsValue(expr, { ...block, g: (v: number) => v * v + 1, ...scope }), `${expr} at ${JSON.stringify(scope)}`);
	for (let x = -2; x <= 2; x += 0.5) for (let y = -1; y <= 1; y += 0.5) check({ x, y });
	assert.equal(calls, 1, "g(a) once for all points");
	block.a = 3; // the slider moved
	check({ x: 1, y: 1 });
	check({ x: 2, y: 0 });
	assert.equal(calls, 2);
	// The point gives a itself (a slider named like the curve's variable): never the stored value.
	check({ x: 1, y: 1, a: 5 });
	check({ x: 1, y: 1, a: 6 });
	check({ x: 1, y: 1 });
	assert.equal(calls, 5);
	// A part that reads the point is not kept: g(x) runs at every point.
	const h = nativeReal(parse("g(x) + a"), block)!;
	calls = 0;
	for (let x = 0; x < 5; x++) h({ x });
	assert.equal(calls, 5);
});
