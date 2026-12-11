import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
	compileWithSeries,
	parseSeqCall,
	rewriteSeries,
	seriesCount,
	seriesIndexNames,
	SERIES_SCOPE,
} from "../src/series.ts";
import { nativeReal, seriesCount as fastCount } from "../src/fastfn.ts";
import { complexValue, nativeComplex, seriesCount as complexCount } from "../src/fastcomplex.ts";
import { derivativeAt, seriesCount as calculusCount, taylorCoefficients } from "../src/calculus.ts";
import { expandLets } from "../src/lets.ts";
import { LayeredScope } from "../src/scope.ts";

const require = createRequire(import.meta.url);
const { parse, complex } = require("mathjs");

const close = (a: number, b: number, tol = 1e-12) =>
	(Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

/** mathjs' value of a formula written with sum(term, k: a..b). */
function viaMathjs(expr: string, scope: Record<string, unknown>, block: Record<string, unknown> = {}): unknown {
	return compileWithSeries(parse(rewriteSeries(expr))).evaluate(new LayeredScope([scope, block, SERIES_SCOPE]));
}

test("rewriteSeries: sums, products, nesting, other calls", () => {
	assert.equal(rewriteSeries("sum(k, k: 1..5)"), " __sum(k, k, 1, 5)");
	assert.equal(rewriteSeries("2sum(k^2,k:0..n) + prod(1 + 1/j, j: 1..(n + 1))"), "2 __sum(k^2, k, 0, n) +  __prod(1 + 1/j, j, 1, (n + 1))");
	assert.equal(rewriteSeries("sum(sum(j k, j: 1..k), k: 1..sum(i, i: 1..3))"), " __sum( __sum(j k, j, 1, k), k, 1,  __sum(i, i, 1, 3))");
	assert.equal(rewriteSeries("sum(1:5) + prod([1, 2])"), "sum(1:5) + prod([1, 2])"); // mathjs' own
	assert.equal(rewriteSeries("sum(k, k: 0.5..2.5)"), " __sum(k, k, 0.5, 2.5)");
	assert.equal(rewriteSeries("a.sum(k, k: 1..2)"), "a.sum(k, k: 1..2)");
	assert.throws(() => rewriteSeries("sum(k, k: 1..)"), /two dots/);
	assert.throws(() => rewriteSeries("sum(k, k: 1-5)"), /two dots/);
	assert.throws(() => rewriteSeries("sum(y, y: 1..3)"), /plot variable/);
	assert.throws(() => rewriteSeries("sum(k, 2, k: 1..3)"), /write sum\(term, k: a\.\.b\)/);
	assert.deepEqual([...seriesIndexNames(rewriteSeries("sum(sum(j, j: 1..k), k: 1..3)"))].sort(), ["j", "k"]);
});

test("parseSeqCall", () => {
	assert.deepEqual(
		(({ args, index, from, to }) => ({ args, index, from, to }))(parseSeqCall("seq((0,sum(k,k:0..n)),n:0..5)")!),
		{ args: ["(0,sum(k,k:0..n))"], index: "n", from: "0", to: "5" }
	);
	assert.equal(parseSeqCall("sin(x)"), null);
	assert.equal(parseSeqCall("sequence(x)"), null);
	assert.throws(() => parseSeqCall("seq((n, n))"), /write seq\(object, n: a\.\.b\)/);
	assert.throws(() => parseSeqCall("seq((n, n), n: 1..3) + 1"), /write seq/);
	assert.throws(() => parseSeqCall("seq(x, x: 1..3)"), /plot variable/);
});

test("seriesCount is the same everywhere", () => {
	const bounds = [-3, -1.5, 0, 0.5, 1, 2.9999999999, 3, 3.5, 4, 1e5, NaN];
	for (const a of bounds) {
		for (const b of bounds) {
			const want = (() => {
				try {
					return seriesCount(a, b);
				} catch (err) {
					return (err as Error).message;
				}
			})();
			for (const f of [fastCount, complexCount, calculusCount]) {
				let got: number | string;
				try {
					got = f(a, b);
				} catch (err) {
					got = (err as Error).message;
				}
				assert.equal(got, want, `${a}..${b}`);
			}
		}
	}
	assert.equal(seriesCount(1, 5), 5);
	assert.equal(seriesCount(1, 4.9999999999), 5); // a slider just below 5
	assert.equal(seriesCount(1, 4.5), 4);
	assert.equal(seriesCount(5, 1), 0);
	assert.equal(seriesCount(NaN, 1), -1);
	assert.throws(() => seriesCount(1, Infinity), /finite bounds/);
	assert.throws(() => seriesCount(0, 1e6), /at most 100000 terms/);
});

test("mathjs: sums and products", () => {
	assert.equal(viaMathjs("sum(k, k: 1..100)", {}), 5050);
	assert.equal(viaMathjs("prod(k, k: 1..10)", {}), 3628800);
	assert.equal(viaMathjs("sum(k, k: 3..1)", {}), 0);
	assert.equal(viaMathjs("prod(k, k: 3..1)", {}), 1);
	assert.ok(close(viaMathjs("sum(x^k/k!, k: 0..30)", { x: 1.5 }) as number, Math.exp(1.5)));
	assert.equal(viaMathjs("sum(sum(j, j: 1..k), k: 1..4)", {}), 20);
	assert.equal(viaMathjs("sum(k > 2, k: 1..5)", {}), 3); // booleans count as 0 and 1
	assert.ok(Number.isNaN(viaMathjs("sum(k, k: 1..n)", { n: NaN }) as number));
	const c = viaMathjs("sum(z^k, k: 0..3)", { z: complex(0, 1) }) as { re: number; im: number };
	assert.ok(close(c.re, 0) && close(c.im, 0)); // 1 + i - 1 - i
	assert.throws(() => viaMathjs("sum(k, k: 1..q)", {}), /Undefined symbol q/);
	assert.throws(() => viaMathjs("sum(k, k: 1..(2 + i))", {}), /must be a real number/);
});

const REAL_CASES: Array<[string, Record<string, number>]> = [
	["sum(sin((2*k - 1)*x)/(2*k - 1), k: 1..n)", { n: 25 }],
	["sum(x^k/k!, k: 0..20)", {}],
	["prod(1 - x^2/(k^2 * pi^2), k: 1..200)", {}],
	["sum(exp(-x^2) * cos(k*x) + sin(x) + sin(x)*k, k: 1..6)", {}], // parts without k, also repeated
	["sum(sum(j^2, j: 1..2) + k^2, k: 1..n)", { n: 4 }], // a value cached in the inner loop must not leak out
	["sum(k^2 + sum(k^2 + j*x, j: 1..3), k: 1..n)", { n: 3 }], // k^2 hoisted out of the inner loop
	["sum(k^2, k: 1..3) + sum(k^2 + x, k: 1..2)", {}], // equal subtrees in two sums
	["sum(sum(j*k*x, j: 1..k), k: 1..n)", { n: 5 }],
	["sum(k, k: 1..floor(x))", {}], // bounds that depend on the point
	["sum(1/(x - k), k: 1..4)", {}],
	["sum(k, k: 1..3) * x", {}], // folded to a constant
	["sum((-1)^k * x^(2*k)/(2*k)!, k: 0..15)", {}],
	["sum(k < x ? k : 0, k: 1..10)", {}],
	["sum(i^2, i: 1..3) + x", {}], // an index named i
	["abs(sum(sqrt(k - 3), k: 1..5))", {}], // complex terms under abs: mathjs for the point
	["sum(k, k: a..b)", { a: 2.5, b: 6 }],
];

test("native sums give mathjs' values", () => {
	for (const [expr, block] of REAL_CASES) {
		const node = parse(rewriteSeries(expr));
		const native = nativeReal(node, block);
		assert.ok(native, `${expr}: native`);
		const compiled = compileWithSeries(node);
		for (let x = -3.3; x <= 3.3; x += 0.37) {
			const want = compiled.evaluate(new LayeredScope([{ x }, block, SERIES_SCOPE]));
			let got: number | string;
			try {
				got = native({ x });
			} catch (err) {
				got = (err as Error).message;
			}
			// Native may hand a point to mathjs (then the plot shows mathjs' value); else it must agree.
			if (got === "evaluate this point with mathjs") continue;
			assert.ok(typeof want === "number", `${expr} at ${x}: native ${got}, mathjs ${String(want)}`);
			assert.ok(typeof got === "number" && close(got, want, 1e-11), `${expr} at ${x}: ${got} vs ${want}`);
		}
	}
});

test("native sums: closed forms and the index outside", () => {
	const at = (expr: string, scope: Record<string, number>, block: Record<string, unknown> = {}) =>
		nativeReal(parse(rewriteSeries(expr)), block)!(scope);
	assert.equal(at("sum(k, k: 1..n)", { x: 0 }, { n: 100 }), 5050);
	assert.equal(at("sum(sum(j*k, j: 1..k), k: 1..4)", { x: 0 }), 65);
	// A parameter k outside the sum is not the index.
	assert.equal(at("k + sum(k, k: 1..3) + k", { x: 0 }, { k: 100 }), 206);
	// Square wave: the Fourier partial sum is near π/4 at x = π/2.
	assert.ok(Math.abs(at("sum(sin((2*k - 1)*x)/(2*k - 1), k: 1..2000)", { x: Math.PI / 2 }) - Math.PI / 4) < 1e-3);
});

test("native sums in a recursive function", () => {
	// f(n) = n < 1 ? 1 : f(0) + … + f(n - 1) = 2^(n - 1) for n ≥ 1: the inner calls run the
	// same loop while the outer one is in the middle of a term.
	const block: Record<string, unknown> = {};
	const body = nativeReal(parse(rewriteSeries("n < 1 ? 1 : sum(f(k) + 0 * k, k: 0..n - 1) + 0 * n")), block, { sensitive: true })!;
	block.f = (n: number) => body({ n });
	for (let n = 1; n <= 8; n++) assert.equal(body({ n }), 2 ** (n - 1), `f(${n})`);
});

test("native complex sums give mathjs' values", () => {
	for (const expr of ["sum(z^k/k!, k: 0..15)", "prod(1 - z/k, k: 1..6)", "sum(sum(z^j, j: 0..k), k: 0..4)", "sum(k * i * z, k: 1..3)"]) {
		const node = parse(rewriteSeries(expr));
		const native = nativeComplex(node, {});
		assert.ok(native, expr);
		const compiled = compileWithSeries(node);
		for (const [re, im] of [[0.3, -0.7], [-1.2, 0.4], [2, 2]]) {
			const z = complex(re, im);
			const want = compiled.evaluate(new LayeredScope([{ z }, SERIES_SCOPE])) as { re: number; im: number };
			const got = native({ z: complexValue(re, im) }) as { re: number; im: number };
			assert.ok(close(got.re, want.re, 1e-11) && close(got.im, want.im, 1e-11), `${expr} at ${re}+${im}i`);
		}
	}
});

test("derivatives and Taylor series of sums are exact", () => {
	const ctx = { scope: { n: 12 } as Record<string, unknown>, defs: new Map() };
	const node = parse(rewriteSeries("sum(x^k/k!, k: 0..n)"));
	// d/dx of the exp partial sum is the partial sum one degree lower.
	const x = 0.7;
	let lower = 0;
	for (let k = 0, f = 1; k <= 11; k++, f *= k) lower += x ** k / f;
	assert.ok(close(derivativeAt(node, "x", x, 1, ctx), lower, 1e-13));
	const c = taylorCoefficients(parse(rewriteSeries("sum((-1)^k * x^(2*k + 1)/(2*k + 1)!, k: 0..6)")), "x", 0, 5, ctx);
	assert.deepEqual(Array.from(c).map((v) => Number(v.toFixed(12))), [0, 1, 0, -1 / 6, 0, 1 / 120].map((v) => Number(v.toFixed(12))));
	assert.throws(() => derivativeAt(parse(rewriteSeries("sum(k, k: 1..x)")), "x", 1.5, 1, ctx), /bounds of a sum/);
});

test("lets are not put in for the index of sum, prod or seq", () => {
	const out = expandLets(["let k = 2", "let u = x + 1", "sum(k u, k: 1..k)", "seq((n, k), n: 1..k)", "let seq = 1"]);
	assert.equal(out.lines[2], "sum(k * (x + 1), k: 1..(2))");
	assert.equal(out.lines[3], "seq((n, (2)), n: 1..(2))");
	assert.match(out.errors[0].message, /plot variable or keyword/); // let seq
});
