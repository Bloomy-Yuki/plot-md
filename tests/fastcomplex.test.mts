import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { COMPLEX_FALLBACK as NATIVE_FALLBACK, COMPLEX_POINT_FALLBACK as POINT_FALLBACK, complexValue, nativeComplex } from "../src/fastcomplex.ts";

const require = createRequire(import.meta.url);
const { parse, complex } = require("mathjs");

type Parts = { re: number; im: number } | null;
const parts = (v: unknown): Parts => {
	if (typeof v === "number") return { re: v, im: 0 };
	if (v && typeof v === "object" && typeof (v as { re?: unknown }).re === "number") {
		const c = v as { re: number; im: number };
		return { re: c.re, im: c.im };
	}
	return null;
};
const same = (a: number, b: number) =>
	Object.is(a, b) || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));

const FORMULAS = [
	"(z^2 - a) / (z^2 + 1)",
	"exp(1 / z)",
	"sqrt(z) + log(z)",
	"sin(z) / z + cos(z) - tan(z)",
	"sinh(z) cosh(z) tanh(z)",
	"z^3 - 1",
	"abs(z) + i arg(z)",
	"conj(z) z + re(z) - im(z)",
	"z^(1/3) + (-2)^z + 2^z",
	"log(z, 2) + sqrt(-4) z + log(-1)",
	"-z + 3 i - pi + e",
	"1 / (z - 1)",
	"z / 0",
	"0 / z",
	"square(z) + z^2",
	// complex.js' special cases of +, -, *, / (∞, 0, NaN), which the native arithmetic copies
	"(z + 1/0) * 0 + z",
	"(1/0 + i) - (1/0 + 2i)",
	"(i / 0) * z",
	"z / (1/0 + i)",
	"(1/0 + i) / (1/0 + i)",
	"0 / (0 * z)",
	"(z * 0) / z",
	"z / (z - z)",
	"(0/0 + z) + 1",
	"2 z / (3 - i) - (z - 2) / (i + 4) * z",
	"z / (re(z) + 0 i)",
];

test("native complex evaluation gives mathjs' values", () => {
	const block = { a: 1.5 };
	for (const expr of FORMULAS) {
		const node = parse(expr);
		const fn = nativeComplex(node, block);
		assert.ok(fn, `should translate ${expr}`);
		const compiled = node.compile();
		for (let i = -6; i <= 6; i++) {
			for (let j = -6; j <= 6; j++) {
				const re = i * 0.5;
				const im = j * 0.5;
				let want: Parts;
				try {
					want = parts(compiled.evaluate({ ...block, z: complex(re, im) }));
				} catch {
					want = null;
				}
				let got: Parts;
				try {
					got = parts(fn({ z: complexValue(re, im) }));
				} catch {
					got = null;
				}
				if (want === null || got === null) {
					assert.equal(got, want, `${expr} at ${re} + ${im}i`);
					continue;
				}
				assert.ok(same(got.re, want.re) && same(got.im, want.im), `${expr} at ${re} + ${im}i: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
			}
		}
	}
});

test("block and plugin functions are called with complex arguments", () => {
	const block: Record<string, unknown> = { g: (w: { mul(b: unknown): unknown }) => w.mul(w) };
	const fn = nativeComplex(parse("g(z) + zeta(z)"), block, { zeta: () => 1 })!;
	assert.ok(fn);
	const v = parts(fn({ z: complexValue(1, 2) }));
	assert.deepEqual(v, { re: -3 + 1, im: 4 });
	// A result that is neither a number nor a complex number: mathjs for this point.
	block.h = () => "text";
	assert.throws(() => nativeComplex(parse("h(z)"), block)!({ z: complexValue(0, 0) }), (e: unknown) => e === POINT_FALLBACK);
});

test("unsupported formulas and values are left to mathjs", () => {
	for (const expr of ["z > 0", "gamma(z)", "[z, 1]", "f(z)'"]) {
		let node;
		try {
			node = parse(expr);
		} catch {
			continue;
		}
		assert.equal(nativeComplex(node, {}), null, expr);
	}
	const fn = nativeComplex(parse("z + q"), {})!;
	assert.throws(() => fn({ z: complexValue(1, 1) }), (e: unknown) => e === NATIVE_FALLBACK);
	assert.throws(() => fn({ z: complexValue(1, 1), q: "x" }), (e: unknown) => e === NATIVE_FALLBACK);
});

test("real points of formulas with complex steps (heatmaps of |f(x + y i)|) match mathjs", () => {
	const block = { s: 3.5 };
	for (const expr of ["abs(exp((x + y*i) + s*i))^0.1", "re(sqrt(x + y*i)) - im(log(x - s*i))", "abs((x + y i)^2 - 1)", "arg(x + y*i)"]) {
		const node = parse(expr);
		const fn = nativeComplex(node, block);
		assert.ok(fn, expr);
		const compiled = node.compile();
		for (let x = -2; x <= 2; x += 0.5) {
			for (let y = -2; y <= 2; y += 0.5) {
				const want = compiled.evaluate({ ...block, x, y });
				const got = fn({ x, y });
				assert.equal(typeof got, typeof want, `${expr} at (${x}, ${y})`);
				if (typeof want === "number") assert.ok(same(got as number, want), `${expr} at (${x}, ${y}): ${String(got)} vs ${want}`);
			}
		}
	}
});

test("conditionals, comparisons and logic on complex values match mathjs", () => {
	const block = { a: 0.5 };
	const formulas = [
		"abs(z) < 1 ? z : 1 / z",
		"z == 0 ? 1 : sin(z) / z",
		"z != i ? z^2 : 0",
		"re(z) > 0 and im(z) > 0 ? z^2 : z",
		"re(z) > 1 or abs(z) <= 0.5 ? 1 : z",
		"not (abs(z) > 1) ? z : 0",
		"(re(z) > 0 xor im(z) > 0) ? z : -z",
		"(abs(z) > 1 ? 1 : 0) * z + (z == 2 * a ? 2 : 0)",
		"z ? 1 : 2",
		"0 < abs(z) < 2 ? z : 0",
		"z > 1 ? 1 : 2",
		"(re(z) > 0 and z) ? 1 : 2",
		"(re(z) > 0 or z) ? 1 : 2",
		"(re(z) * 3) % 2 + z",
		"z % 2",
		"re(z) >= a ? (im(z) <= 0 ? 1 : 2) : 3",
	];
	for (const expr of formulas) {
		const node = parse(expr);
		const fn = nativeComplex(node, block);
		assert.ok(fn, `should translate ${expr}`);
		const compiled = node.compile();
		for (let i = -4; i <= 4; i++) {
			for (let j = -4; j <= 4; j++) {
				const re = i * 0.5;
				const im = j * 0.5;
				let want: Parts;
				try {
					want = parts(compiled.evaluate({ ...block, z: complex(re, im) }));
				} catch {
					want = null;
				}
				let got: Parts;
				try {
					got = parts(fn({ z: complexValue(re, im) }));
				} catch {
					got = null;
				}
				if (want === null || got === null) {
					assert.equal(got, want, `${expr} at ${re} + ${im}i`);
					continue;
				}
				assert.ok(same(got.re, want.re) && same(got.im, want.im), `${expr} at ${re} + ${im}i: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
			}
		}
	}
	// A comparison as the whole formula is true/false in mathjs: not translated.
	for (const expr of ["abs(z) < 1", "z == 0", "re(z) > 0 and im(z) > 0"]) assert.equal(nativeComplex(parse(expr), {}), null, expr);
	// mathjs refuses true/false next to complex numbers (true * 2i): left to mathjs.
	for (const expr of ["(abs(z) > 1) * z", "z + (z == 0)", "sin(abs(z) > 1)", "(abs(z) > 1) == z"]) {
		assert.equal(nativeComplex(parse(expr), {}), null, expr);
	}
});

test("complex tail calls hand back their arguments", () => {
	const node = parse("n == 0 or abs(z) > 2 ? n : m(n - 1, c, z^2 + c)");
	const tails = new Set<unknown>();
	node.traverse((t: { type: string; fn?: { name?: string } }) => {
		if (t.type === "FunctionNode" && t.fn?.name === "m") tails.add(t);
	});
	const state: { args: unknown[] | null } = { args: null };
	const fn = nativeComplex(node, {}, {}, { nodes: tails, state })!;
	assert.ok(fn);
	assert.equal(fn({ n: 3, c: complexValue(0.25, 0.5), z: complexValue(0, 0) }), 0);
	assert.equal(state.args?.[0], 2);
	assert.deepEqual(parts(state.args?.[2]), { re: 0.25, im: 0.5 });
	state.args = null;
	assert.equal(fn({ n: 3, c: complexValue(0, 0), z: complexValue(3, 0) }), 3);
	assert.equal(state.args, null);
});
