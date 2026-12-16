// Whole-block tests: main.ts is bundled with a stand-in for "obsidian" (obsidian-stub.mjs)
// and its parsing and evaluation are driven the way renderPlotNow drives them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { parseParameterLine } from "../src/params.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "plot-md-test-"));
const outfile = join(dir, "main.mjs");
await build({
	entryPoints: [join(here, "../src/main.ts")],
	bundle: true,
	platform: "node",
	format: "esm",
	outfile,
	alias: { obsidian: join(here, "obsidian-stub.mjs") },
	logLevel: "silent",
});
const { default: Plugin } = await import(pathToFileURL(outfile).href);
rmSync(dir, { recursive: true, force: true });

type Evaluator = { fn: unknown; at(x: number, y?: number): number | null; errors: string[] };

/** Parses a block like renderPlotNow and returns its last line as an evaluator of (x, y). */
function lastLine(lines: string[]): Evaluator {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const p: any = new Plugin({}, {});
	const expansion = p.expandBlockLets(lines);
	const errors: string[] = expansion.errors.map((e: { message: string }) => e.message);
	const expanded: string[] = expansion.lines;
	const ctx = p.newContext();
	ctx.lets = expansion.defs;
	const done = new Set<number>();
	expanded.forEach((line, idx) => {
		const param = parseParameterLine(line);
		if (!param) return;
		done.add(idx);
		ctx.scope[param.name] = Number(p.cx(param.expr, ctx).evaluate());
	});
	for (const idx of p.registerDefinitions(expanded, lines, ctx, errors, (i: number) => done.has(i))) done.add(idx);
	const last = expanded.length - 1;
	const item = p.parseLine(expanded[last], last, false, ctx, lines[last]);
	return { fn: item.fn, errors, at: (x, y = 0) => p.safeEval(item.fn, { x, y }) };
}

const close = (a: number | null, b: number, tol = 1e-9) => a !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test("piecewise inside a sum sees the index of the sum", () => {
	const block = lastLine(["J = 2", "heatmap(sum({x < 0: j, 1}, j: 0..2J))"]);
	assert.deepEqual(block.errors, []);
	assert.ok(close(block.at(-0.5, 0), 0 + 1 + 2 + 3 + 4), String(block.at(-0.5, 0)));
	assert.ok(close(block.at(0.5, 0), 5), String(block.at(0.5, 0)));
	// The same as the ? : form, which always worked.
	const ternary = lastLine(["J = 2", "heatmap(sum((x < 0 ? j : 1), j: 0..2J))"]);
	for (const x of [-0.7, 0.3]) assert.ok(close(block.at(x), ternary.at(x) as number));
});

test("piecewise with complex values inside a sum", () => {
	// |sum_j e^{i j x}|^2 for x < 0, |sum_j e^{-i j x}|^2 otherwise: both are |sum_j e^{i j x}|^2.
	const block = lastLine(["heatmap(abs(sum({x < 0: exp(i j x), exp(-i j x)}, j: 0..3))^2 + 0 y)"]);
	assert.deepEqual(block.errors, []);
	const exact = (x: number) => {
		let re = 0;
		let im = 0;
		for (let j = 0; j <= 3; j++) {
			re += Math.cos(j * x);
			im += Math.sin(j * x);
		}
		return re * re + im * im;
	};
	for (const x of [-1.3, -0.2, 0.4, 2.1]) assert.ok(close(block.at(x, 0), exact(x)), `${block.at(x, 0)} vs ${exact(x)}`);
});

test("piecewise in a sum: a nested sum's own index stays local", () => {
	const block = lastLine(["y = sum({x < 0: sum(k, k: 1..j), j}, j: 1..3)"]);
	assert.deepEqual(block.errors, []);
	// x < 0: (1) + (1 + 2) + (1 + 2 + 3) = 10; x > 0: 1 + 2 + 3 = 6
	assert.ok(close(block.at(-1), 10), String(block.at(-1)));
	assert.ok(close(block.at(1), 6), String(block.at(1)));
});

test("piecewise with a typo is not drawn where the typo is used", () => {
	let block: Evaluator;
	try {
		block = lastLine(["y = {x < 0: nosuchname, 1}"]);
	} catch (err) {
		assert.match((err as Error).message, /nosuchname/);
		return;
	}
	assert.equal(block.at(-1), null);
});

test("a sequence may use sum and prod", () => {
	const block = lastLine(["s(n) = sum(k^2, k: 1..n)", "p(n) = prod(k, k: 1..n)", "y = s(3) + p(4) + 0 x"]);
	assert.deepEqual(block.errors, []);
	assert.ok(close(block.at(0), 14 + 24), String(block.at(0)));
});

test("a sequence with a sum over a loop of another sequence", () => {
	const block = lastLine(["a(n) = n == 0 ? 1 : 2 a(n - 1)", "s(n) = sum(a(k), k: 0..n)", "y = s(5) + 0 x"]);
	assert.deepEqual(block.errors, []);
	assert.ok(close(block.at(0), 63), String(block.at(0)));
});

test("heatmap of sequences with complex values: right values, native complex evaluation", () => {
	const lines = [
		"q(n) = sqrt(1 - n)", // complex for n > 1
		"c(n) = exp(i n) q(n)",
		"heatmap(abs(sum(c(j) exp(i j x), j: 0..4))^2 + y)",
	];
	const block = lastLine(lines);
	assert.deepEqual(block.errors, []);
	const exact = (x: number, y: number) => {
		let re = 0;
		let im = 0;
		for (let j = 0; j <= 4; j++) {
			// q(j) = sqrt(1 - j): real for j <= 1, i sqrt(j - 1) otherwise
			const qr = j <= 1 ? Math.sqrt(1 - j) : 0;
			const qi = j <= 1 ? 0 : Math.sqrt(j - 1);
			const ph = j + j * x;
			re += qr * Math.cos(ph) - qi * Math.sin(ph);
			im += qr * Math.sin(ph) + qi * Math.cos(ph);
		}
		return re * re + im * im + y;
	};
	for (const [x, y] of [[0.3, 0], [-1.2, 0.5], [2.5, -1]]) assert.ok(close(block.at(x, y), exact(x, y)), `${block.at(x, y)} vs ${exact(x, y)}`);
	// The points went through the native complex evaluator, not mathjs.
	const fast = block.fn as { complex?: unknown };
	assert.equal(typeof fast.complex, "function");
});

// ---------- random numbers ----------

/** Parses a block like renderPlotNow with the random functions of one frame; returns the last line's objects. */
function randomBlock(lines: string[], seed: number, sliders: Record<string, number> = {}) {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const p: any = new Plugin({}, {});
	const expansion = p.expandBlockLets(lines);
	const expanded: string[] = expansion.lines;
	const random = p.blockRandomFor(expanded, seed, sliders);
	const ctx = p.newContext(random.random);
	ctx.lets = expansion.defs;
	const errors: string[] = random.errors.map((e: { message: string }) => e.message);
	const done = new Set<number>(random.seedLines);
	expanded.forEach((line, idx) => {
		if (done.has(idx)) return;
		const param = parseParameterLine(line);
		if (!param) return;
		done.add(idx);
		ctx.scope[param.name] = sliders[param.name] ?? Number(p.cx(param.expr, ctx).evaluate());
	});
	for (const idx of p.registerDefinitions(expanded, lines, ctx, errors, (i: number) => done.has(i))) done.add(idx);
	const last = expanded.length - 1;
	const items = p.parseLineOrSeq(expanded[last], last, false, ctx, lines[last], { left: 1000 });
	return { scope: ctx.scope as Record<string, unknown>, items, errors, key: random.key as string };
}

test("random parameters: new values for each slider position, the same values for the same position", () => {
	const a = (seed: number, n: number) =>
		randomBlock(["n = 0 [slider: 0..10, step: 1, play]", "a = random(2, 5)", "y = a"], seed, { n }).scope.a as number;
	assert.equal(a(1, 3), a(1, 3));
	assert.notEqual(a(1, 3), a(1, 4));
	assert.notEqual(a(1, 3), a(2, 3));
	assert.ok(a(1, 3) >= 2 && a(1, 3) < 5);
	// seed: fixes the numbers whatever the block's own seed is.
	const fixed = (seed: number) => randomBlock(["seed: 42", "a = random()", "y = a"], seed).scope.a;
	assert.equal(fixed(1), fixed(99));
	assert.deepEqual(randomBlock(["seed: many", "y = x"], 1).errors, ["use seed: and a number, like seed: 42"]);
});

test("a random walk from noise grows with its slider and keeps its earlier steps", () => {
	const walk = (N: number) =>
		randomBlock(
			[
				"seed: 7",
				"N = 0 [slider: 0..50, step: 1, play]",
				"X(n) = X(n - 1) + cos(2pi noise(n)), X(0) = 0",
				"Y(n) = Y(n - 1) + sin(2pi noise(n)), Y(0) = 0",
				"seq((X(n), Y(n)), n: 0..N) [blue]",
			],
			0,
			{ N }
		);
	const short = walk(5);
	const long = walk(20);
	assert.deepEqual(long.errors, []);
	assert.equal(short.items.length, 6);
	assert.equal(long.items.length, 21);
	// The first six points are the same in both frames, and every step has length 1.
	const pts = (items: Array<{ point: { x: number; y: number } }>) => items.map((i) => [i.point.x, i.point.y]);
	assert.deepEqual(pts(long.items).slice(0, 6), pts(short.items));
	for (let i = 1; i < long.items.length; i++) {
		const [x0, y0] = pts(long.items)[i - 1];
		const [x1, y1] = pts(long.items)[i];
		assert.ok(close(Math.hypot(x1 - x0, y1 - y0), 1), `step ${i}`);
	}
	// Blocks with random numbers get their seed into image cache keys, others don't.
	assert.notEqual(long.key, "");
	assert.equal(randomBlock(["y = x^2"], 1).key, "");
});

test("random points in a seq: each object draws its own numbers", () => {
	const cloud = randomBlock(["n = 0 [slider: 0..9, step: 1, play]", "seq((randn(), randn()), k: 1..50)"], 3, { n: 2 });
	const xs = cloud.items.map((i: { point: { x: number } }) => i.point.x);
	assert.equal(new Set(xs).size, 50);
	// A curve of noise gets no discontinuity marks (it jumps everywhere).
	assert.equal(randomBlock(["y = random()"], 1).items[0].discontinuityHints, undefined);
});
