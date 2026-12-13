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
