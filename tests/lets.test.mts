import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { expandLets, isLetLine } from "../src/lets.ts";

const require = createRequire(import.meta.url);
const { evaluate } = require("mathjs");

const FUNCTIONS = new Set(["sin", "cos", "sqrt", "exp", "laguerre", "legendre", "abs"]);
const opts = {
	taken: (name: string) => (FUNCTIONS.has(name) ? "is a built-in function or constant" : null),
	isFunction: (name: string) => FUNCTIONS.has(name),
};

test("let variables are put in, in parentheses, and their lines marked", () => {
	const r = expandLets(["let rho = 8 sqrt(x^2 + y^2)", "heatmap(rho^2 exp(-rho))"], opts);
	assert.deepEqual(r.errors, []);
	assert.deepEqual([...r.letLines], [0]);
	assert.equal(r.lines[1], "heatmap((8 sqrt(x^2 + y^2))^2 exp(-(8 sqrt(x^2 + y^2))))");
	assert.equal(r.lines[0], "let rho = 8 sqrt(x^2 + y^2)", "let lines stay as written");
});

test("products stay products: a0 rho, 2rho, rho x; calls stay calls: sin rho", () => {
	const r = expandLets(["let rho = x + 1", "a0 rho", "2rho", "rho x", "sin rho", "rho2 + rho_1"], opts);
	assert.deepEqual(r.lines.slice(1), ["a0 * (x + 1)", "2(x + 1)", "(x + 1) x", "sin (x + 1)", "rho2 + rho_1"]);
	// And mathjs agrees on the meaning.
	assert.equal(evaluate("a0 * (x + 1)", { a0: 3, x: 1 }), 6);
	assert.equal(evaluate("2(x + 1)", { x: 1 }), 4);
	assert.equal(evaluate("sin (x + 1)", { x: -1 }), 0);
});

test("let functions: arguments go in for the parameters", () => {
	const r = expandLets(
		["let R(u, l) = u^(2l) exp(-u)", "let rho = 8 sqrt(x^2 + y^2)", "heatmap(a0 R(rho, 2) + R(2, 1))"],
		opts
	);
	assert.deepEqual(r.errors, []);
	assert.equal(
		r.lines[2],
		"heatmap(a0 * (((8 sqrt(x^2 + y^2)))^(2(2)) exp(-((8 sqrt(x^2 + y^2))))) + ((2)^(2(1)) exp(-(2))))"
	);
	assert.ok(Math.abs(evaluate(r.lines[2].slice(8, -1), { a0: 1, x: 0.1, y: 0 }) - (0.8 ** 4 * Math.exp(-0.8) + 4 * Math.exp(-2))) < 1e-12);
});

test("lets may use earlier lets, parameters and x, y; parameters hide earlier lets", () => {
	const r = expandLets(
		["let r2 = x^2 + y^2", "let rho = k sqrt(r2)", "let F(rho) = rho + 1", "rho + F(3)"],
		opts
	);
	assert.deepEqual(r.errors, []);
	assert.equal(r.lines[3], "(k sqrt((x^2 + y^2))) + ((3) + 1)");
});

test("option lines and [...] modifiers are not expanded", () => {
	const r = expandLets(["let a = 2", "title: a plot of a", "x^a [\"a label a\", range: 0..a]"], {});
	assert.equal(r.lines[1], "title: a plot of a");
	assert.equal(r.lines[2], 'x^(2) ["a label a", range: 0..a]');
});

test("errors: reserved, duplicate, built-in, self-use, arity, malformed", () => {
	const r = expandLets(
		[
			"let x = 2",
			"let q = 1",
			"let q = 2",
			"let sin = 3",
			"let w2 = w2 + 1",
			"let G(u) = u^2",
			"G(1, 2)",
			"G + 1",
			"let = 5",
			"let H(u, u) = u",
			"f(x) = x^2",
			"let f = 3",
		],
		opts
	);
	const byLine = new Map(r.errors.map((e) => [e.line, e.message]));
	assert.match(byLine.get(0) ?? "", /plot variable/);
	assert.match(byLine.get(2) ?? "", /already defined by an earlier let/);
	assert.match(byLine.get(3) ?? "", /built-in/);
	assert.match(byLine.get(4) ?? "", /uses itself/);
	assert.match(byLine.get(6) ?? "", /takes 1 argument \(u\), got 2/);
	assert.match(byLine.get(7) ?? "", /call it as G\(u\)/);
	assert.match(byLine.get(8) ?? "", /use let name = expression/);
	assert.match(byLine.get(9) ?? "", /must differ/);
	assert.match(byLine.get(11) ?? "", /already defined as f\(x\)/);
	assert.equal(r.lines[10], "f(x) = x^2");
});

test("blocks without lets are unchanged; isLetLine needs the keyword", () => {
	const lines = ["a = 2 [slider: 0..5]", "sin(a x)", "letter = 3"];
	assert.deepEqual(expandLets(lines, opts).lines, lines);
	assert.equal(isLetLine("let a = 1"), true);
	assert.equal(isLetLine("letter = 3"), false);
});

test("parameters don't capture variables inside earlier lets", () => {
	// rho's x is the point being drawn, not g's parameter x.
	const r = expandLets(["let rho = sqrt(x^2 + y^2)", "let g(x) = rho x", "heatmap(g(2))"], opts);
	assert.deepEqual(r.errors, []);
	assert.equal(evaluate(r.lines[2].slice(8, -1), { x: 3, y: 4 }), 5 * 2);
	const t = expandLets(["let k = 3 t", "let F(t) = k + t", "F(1)"], {});
	assert.equal(evaluate(t.lines[2], { t: 10 }), 30 + 1);
	// A function may use its own name as a parameter name.
	const u = expandLets(["let u(u) = u^2", "u(3)"], {});
	assert.deepEqual(u.errors, []);
	assert.equal(evaluate(u.lines[1]), 9);
});

test("numbers with exponents are not split into a let named e", () => {
	const r = expandLets(["let k = 3", "1e5 k + 2.5e-3"], {});
	assert.equal(r.lines[1], "1e5 (3) + 2.5e-3");
	assert.equal(evaluate(r.lines[1]), 300000.0025, "a number before ( is a product in mathjs");
});
