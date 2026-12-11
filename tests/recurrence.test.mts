import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
	argumentKey,
	makeSequence,
	MAX_CACHE,
	MAX_LOOP_STEPS,
	MAX_RECURSION_DEPTH,
	MAX_WASTED_STEPS,
	parseDefinition,
	parseInitialValue,
	tailCalls,
	type FormulaNode,
	type TailState,
} from "../src/recurrence.ts";
import { expandLets } from "../src/lets.ts";
import { formatLabelValue } from "../src/annotate.ts";
import { derivativeAt } from "../src/calculus.ts";
import { rewriteSeries } from "../src/series.ts";

const require = createRequire(import.meta.url);
const { parse } = require("mathjs");

test("parseDefinition: forms", () => {
	assert.deepEqual(parseDefinition("a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1"), {
		name: "a",
		params: [{ name: "n", shift: 0 }],
		body: "a(n - 1) + a(n - 2)",
		initials: [
			{ name: "a", args: ["0"], value: "0" },
			{ name: "a", args: ["1"], value: "1" },
		],
	});
	assert.deepEqual(parseDefinition("u(n+1) = r u(n) (1 - u(n))")?.params, [{ name: "n", shift: 1 }]);
	assert.deepEqual(parseDefinition("v(k - 2) = v(k)")?.params, [{ name: "k", shift: -2 }]);
	assert.deepEqual(parseDefinition("C(n, k) = k == 0 or k == n ? 1 : C(n-1, k-1) + C(n-1, k)")?.params.map((p) => p.name), ["n", "k"]);
	assert.equal(parseDefinition("c(n) = n == 1 ? 0 : 1 + c(n % 2 == 0 ? n/2 : 3n + 1)")?.body, "n == 1 ? 0 : 1 + c(n % 2 == 0 ? n/2 : 3n + 1)");
	assert.equal(parseDefinition("g(x, n) = x^n")?.params.length, 2); // x may be one of several parameters
});

test("parseDefinition: other lines and mistakes", () => {
	for (const line of ["f(x) = x^2", "g(z) = z^2", "r(t) = 1 + cos(t)", "y = x", "a(0) = 1", "a(2k) = 1", "sin(x) = y", "x^2 + y^2 = 4", "a(n) == 3", "(1, 2)", "y(n) = n"]) {
		assert.equal(parseDefinition(line), null, line);
	}
	assert.throws(() => parseDefinition("a(n, n) = 1"), /different names/);
	assert.throws(() => parseDefinition("a(y) = 1"), /plot variable/);
	assert.throws(() => parseDefinition("a(n) = n, b(0) = 1"), /initial values like a\(0\) = 1/);
	assert.throws(() => parseDefinition("a(n) = n, 3"), /initial values/);
});

test("parseInitialValue", () => {
	const names = new Set(["a", "C"]);
	assert.deepEqual(parseInitialValue("a(0) = 1", names), { name: "a", args: ["0"], value: "1" });
	assert.deepEqual(parseInitialValue("C(0, 0) = 1", names), { name: "C", args: ["0", "0"], value: "1" });
	assert.deepEqual(parseInitialValue("a(-1) = sqrt(2)", names), { name: "a", args: ["-1"], value: "sqrt(2)" });
	assert.equal(parseInitialValue("b(0) = 1", names), null); // not a defined name
	assert.equal(parseInitialValue("a(n) = 1", names), null); // a definition
	assert.equal(parseInitialValue("a(0) == 1", names), null);
});

/** A sequence from a JS formula, counting how often the formula runs. */
function sequence(formula: (self: (...a: unknown[]) => unknown, n: number) => number, initials: Record<string, number> = {}, depth = { now: 0 }) {
	let runs = 0;
	let deepest = 0;
	const self: (...a: unknown[]) => unknown = makeSequence({
		name: "a",
		arity: 1,
		evaluate: (args) => {
			runs++;
			deepest = Math.max(deepest, depth.now);
			return formula(self, args[0] as number);
		},
		initials: new Map(Object.entries(initials)),
		depth,
		recursive: true,
	});
	return { self, runs: () => runs, deepest: () => deepest };
}

test("makeSequence: initial values, cache and shallow recursion", () => {
	const fib = sequence((a, n) => (a(n - 1) as number) + (a(n - 2) as number), { "0": 0, "1": 1 });
	assert.equal(fib.self(10), 55);
	assert.equal(fib.self(90), 2880067194370816000);
	// Each value once (2..90), and the values below come first, so calls stay shallow.
	assert.equal(fib.runs(), 89);
	assert.ok(fib.deepest() <= 2, `depth ${fib.deepest()}`);
	assert.equal(fib.self(1400), fib.self(1400));
	assert.ok(Math.abs((fib.self(1000) as number) / (fib.self(999) as number) - (1 + Math.sqrt(5)) / 2) < 1e-12);
	// No initial values: a condition ends the recursion.
	const fact = sequence((a, n) => (n === 0 ? 1 : n * (a(n - 1) as number)));
	assert.equal(fact.self(20), 2432902008176640000);
	assert.equal(fact.self(170) as number > 1e306, true);
});

test("makeSequence: endless recursion fails once with a clear message", () => {
	const endless = sequence((a, n) => (a(n - 1) as number) + 1);
	assert.throws(() => endless.self(3), new RegExp(`deeper than ${MAX_RECURSION_DEPTH} steps; give it a starting value like a\\(0\\) = 1`));
	const runs = endless.runs();
	assert.throws(() => endless.self(3), /deeper than/);
	assert.equal(endless.runs(), runs, "the failure is remembered");
	// Fibonacci at a negative index never reaches a(0) and a(1).
	const fib = sequence((a, n) => (a(n - 1) as number) + (a(n - 2) as number), { "0": 0, "1": 1 });
	assert.throws(() => fib.self(-1), /deeper than/);
	assert.equal(fib.self(5), 5); // the failure doesn't disturb other values
});

test("makeSequence: several arguments, mutual recursion, other values", () => {
	const depth = { now: 0 };
	const C: (...a: unknown[]) => unknown = makeSequence({
		name: "C",
		arity: 2,
		evaluate: ([n, k]) => (k === 0 || k === n ? 1 : (C((n as number) - 1, (k as number) - 1) as number) + (C((n as number) - 1, k) as number)),
		initials: new Map(),
		depth,
		recursive: true,
	});
	assert.equal(C(30, 15), 155117520);
	assert.throws(() => C(1), /C takes 2 arguments, got 1/);
	// p(n) = q(n - 1) + 1, q(n) = 2 p(n), p(0) = 0
	let q: (...a: unknown[]) => unknown = () => 0;
	const p = makeSequence({ name: "p", arity: 1, evaluate: ([n]) => (q((n as number) - 1) as number) + 1, initials: new Map([["0", 0]]), depth, recursive: true });
	q = makeSequence({ name: "q", arity: 1, evaluate: ([n]) => 2 * (p(n) as number), initials: new Map(), depth, recursive: true });
	assert.equal(p(5), 31);
	assert.equal(depth.now, 0);
	assert.equal(argumentKey([1, -0, 2.5]), "1,0,2.5");
	assert.equal(argumentKey([1, { re: 1, im: 2 }]), null); // complex arguments are not cached
});

test("lets: the parameters of a definition hide lets; a let can't reuse a definition's name", () => {
	const out = expandLets(["let k = 5", "let w2 = 2", "b(k) = k^2 + w2", "c(n + 1) = c(n) + k", "b(3) + k"]);
	assert.deepEqual(out.errors, []);
	assert.equal(out.lines[2], "b(k) = k^2 + (2)");
	assert.equal(out.lines[3], "c(n + 1) = c(n) + (5)");
	assert.equal(out.lines[4], "b(3) + (5)");
	assert.match(expandLets(["a(n) = n", "let a = 1"]).errors[0].message, /already defined as a\(n\)/);
});

test("labels show large values with 4 significant digits", () => {
	assert.equal(formatLabelValue(2880067194370816000), "2.88e+18");
	assert.equal(formatLabelValue(2880067194370816000, undefined, true), "2.88\\times 10^{18}");
	assert.equal(formatLabelValue(123456789012345), "123456789012345");
	assert.equal(formatLabelValue(-1.3069892237633987e308), "−1.307e+308");
});

test("calculus: a function of the block at constant arguments is a constant", () => {
	// Σ F_k x^k / k!: its derivative is Σ F_(k+1) x^k / k!
	const fib = [0, 1];
	for (let k = 2; k <= 20; k++) fib.push(fib[k - 1] + fib[k - 2]);
	const ctx = { scope: { a: (k: number) => fib[k] } as Record<string, unknown>, defs: new Map() };
	const node = parse(rewriteSeries("sum(a(k) * x^k / k!, k: 0..15)"));
	const x = 0.8;
	let want = 0;
	for (let k = 0, f = 1; k <= 14; k++, f *= k) want += (fib[k + 1] * x ** k) / f;
	assert.ok(Math.abs(derivativeAt(node, "x", x, 1, ctx) - want) < 1e-12);
});

test("tailCalls: calls of the function as the formula's last step", () => {
	const count = (body: string, name: string, arity: number) => tailCalls(parse(body) as FormulaNode, name, arity)?.size ?? null;
	assert.equal(count("n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)", "esc", 5), 1);
	assert.equal(count("n == 1 ? k : (n % 2 == 0 ? c(n / 2, k + 1) : c(3 n + 1, k + 1))", "c", 2), 2);
	assert.equal(count("(a(n - 1))", "a", 1), 1);
	assert.equal(count("a(n - 1) + 1", "a", 1), null); // more to do after the call
	assert.equal(count("n == 0 ? 1 : n a(n - 1)", "a", 1), null);
	assert.equal(count("a(n - 1) > 3 ? 1 : a(n - 2)", "a", 1), null); // a call in the condition
	assert.equal(count("n < 1 ? 0 : a(a(n - 1))", "a", 1), null); // a call in an argument
	assert.equal(count("n + 1", "a", 1), null); // no call at all
	assert.equal(count("n < 1 ? 0 : a(n - 1, 2)", "a", 1), null); // another number of arguments
	assert.equal(count("n < 1 ? 0 : b(n - 1)", "a", 1), null); // another function
});

/** A definition run as a loop: `step` returns a value, or the next arguments. */
function loopSequence(arity: number, step: (args: number[]) => { value: number } | { next: number[] }, initials: Record<string, number> = {}) {
	let runs = 0;
	const depth = { now: 0 };
	const tail: TailState = { loop: true, args: null };
	const f = makeSequence({
		name: "f",
		arity,
		evaluate: (args) => {
			runs++;
			const r = step(args as number[]);
			if ("value" in r) return r.value;
			tail.args = r.next;
			return 0;
		},
		initials: new Map(Object.entries(initials)),
		depth,
		recursive: true,
		tail,
	});
	return { f, runs: () => runs, depth };
}

test("makeSequence: a definition that ends in a call of itself runs as a loop", () => {
	// c(n, k) = n == 1 ? k : c(n % 2 == 0 ? n / 2 : 3 n + 1, k + 1): Collatz steps
	const collatz = loopSequence(2, ([n, k]) => (n === 1 ? { value: k } : { next: [n % 2 === 0 ? n / 2 : 3 * n + 1, k + 1] }));
	assert.equal(collatz.f(27, 0), 111);
	assert.equal(collatz.runs(), 112);
	// Far deeper than a recursion may go, without a stack.
	const down = loopSequence(1, ([n]) => (n <= 0 ? { value: 42 } : { next: [n - 1] }));
	assert.equal(down.f(50000), 42);
	assert.equal(down.depth.now, 0);
	// A starting value ends the chain.
	const start = loopSequence(1, ([n]) => ({ next: [n - 1] }), { "0": 7 });
	assert.equal(start.f(30000), 7);
	assert.equal(start.runs(), 30000);
	// One parameter: values computed before end the chain too.
	assert.equal(down.f(50010), 42);
	assert.ok(down.runs() <= 50001 + 11, `runs ${down.runs()}`);
});

test("makeSequence: endless loops stop, and a definition that keeps failing fails at once", () => {
	const endless = loopSequence(2, ([n, k]) => ({ next: [n + 1, k] }));
	assert.throws(() => endless.f(0, 0), new RegExp(`deeper than ${MAX_LOOP_STEPS} steps`));
	// After an endless loop, others get the depth limit (a heatmap full of them stays quick).
	assert.throws(() => endless.f(0, 1), new RegExp(`deeper than ${MAX_RECURSION_DEPTH} steps`));
	// The two failures above wasted MAX_LOOP_STEPS + 1000 steps; leave room for exactly one more.
	const failures = (MAX_WASTED_STEPS - MAX_LOOP_STEPS) / MAX_RECURSION_DEPTH - 2;
	for (let k = 2; k < 2 + failures; k++) assert.throws(() => endless.f(0, k), /deeper than/);
	const runs = endless.runs();
	assert.throws(() => endless.f(0, -1), /deeper than/);
	assert.throws(() => endless.f(0, -2), /deeper than/);
	assert.equal(endless.runs(), runs + MAX_RECURSION_DEPTH + 1, "one more try, then none");
	// A few failures (Fibonacci at negative n in a(floor(x))) don't stop the other values.
	const fib = sequence((a, n) => (a(n - 1) as number) + (a(n - 2) as number), { "0": 0, "1": 1 });
	for (let n = -1; n >= -20; n--) assert.throws(() => fib.self(n), /deeper than/);
	assert.equal(fib.self(30), 832040);
});

test("makeSequence: the cache keeps at most two generations", () => {
	let runs = 0;
	const g = makeSequence({
		name: "g",
		arity: 2,
		evaluate: ([a, b]) => {
			runs++;
			return (a as number) + (b as number);
		},
		initials: new Map(),
		depth: { now: 0 },
		recursive: false,
	});
	g(-1, -1);
	for (let i = 0; i < 2 * MAX_CACHE + 10; i++) g(i, 0.5);
	const before = runs;
	g(2 * MAX_CACHE, 0.5); // recent: still there
	assert.equal(runs, before);
	g(-1, -1); // the oldest: dropped
	assert.equal(runs, before + 1);
	// One parameter: after values are dropped, a(n) computes the ones below it in order again.
	const a = sequence((self, n) => (n < 1 ? 1 : (self(n - 1) as number) + 1));
	assert.equal(a.self(4000), 4001);
	for (let i = 1; i <= 2 * MAX_CACHE + 10; i++) a.self(i / (2 * MAX_CACHE + 20)); // fills the cache
	assert.equal(a.self(5000), 5001);
});

test("makeSequence: starting values set after the function exists count", () => {
	const initials = new Map<string, unknown>();
	const a: (...args: unknown[]) => unknown = makeSequence({
		name: "a",
		arity: 1,
		evaluate: ([n]) => (a((n as number) - 1) as number) + 1,
		initials,
		depth: { now: 0 },
		recursive: true,
	});
	initials.set("5", 1); // like a(5) = 1 on a later line
	assert.equal(a(2000), 1996); // computed upwards from a(5), not 1995 calls deep
});
