import { test } from "node:test";
import assert from "node:assert/strict";
import { addSide, fillValues, formatLabelValue, parseTextCall, type LabelSides } from "../src/annotate.ts";
import { expandLets } from "../src/lets.ts";

test("parseTextCall: positions and text", () => {
	assert.deepEqual(parseTextCall('text(2, 1, "hello")'), { x: "2", y: "1", text: "hello" });
	assert.deepEqual(parseTextCall("Text ( -pi, a + 1 , 'single' ) "), { x: "-pi", y: "a + 1", text: "single" });
	// Commas, brackets, braces and the other quote inside the text.
	assert.deepEqual(parseTextCall('text(0, 40, "$d = \\val{d, 2}$, [0, 1], it\'s")'), {
		x: "0",
		y: "40",
		text: "$d = \\val{d, 2}$, [0, 1], it's",
	});
	// Formulas with commas and primes in the positions.
	assert.deepEqual(parseTextCall('text(max(a, b), f\'(2), "m")'), { x: "max(a, b)", y: "f'(2)", text: "m" });
	assert.deepEqual(parseTextCall("text(1, f'(2), 'slope')"), { x: "1", y: "f'(2)", text: "slope" });
	assert.deepEqual(parseTextCall('text(1, 2, "")'), { x: "1", y: "2", text: "" });
});

test("parseTextCall: other lines and bad text lines", () => {
	assert.equal(parseTextCall("sin(x)"), null);
	assert.equal(parseTextCall("textbook(x)"), null);
	assert.equal(parseTextCall("context(1, 2)"), null);
	for (const bad of ['text(1, "a")', "text(1, 2, hello)", 'text(1, 2, 3, "a")', 'text("a")', 'text(1, 2, "a"', 'text(, 2, "a")']) {
		assert.throws(() => parseTextCall(bad), /use text\(x, y, "label"\)/, bad);
	}
});

test("fillValues: values, decimals, lets of the evaluator, math and plain text", () => {
	const scope: Record<string, number> = { s: 2.5, d: -0.0004, big: 1.5e21, n: 3 };
	const evaluate = (f: string) => {
		const v = scope[f.trim()];
		if (v === undefined) throw new Error(`Undefined symbol ${f.trim()}`);
		return v;
	};
	assert.equal(fillValues("a = s", evaluate), "a = s"); // no \val: unchanged
	assert.equal(fillValues("a = \\val{s}", evaluate), "a = 2.5");
	assert.equal(fillValues("$a = \\val{s, 2}$", evaluate), "$a = 2.50$");
	assert.equal(fillValues("$n = \\val{n}$, $s = \\val { s , 0 }$", evaluate), "$n = 3$, $s = 3$");
	assert.equal(fillValues("d = \\val{d, 2}", evaluate), "d = 0.00"); // no -0.00
	assert.equal(fillValues("d = \\val{d}", evaluate), "d = \u22120.0004"); // plain text: real minus
	assert.equal(fillValues("$d = \\val{d}$", evaluate), "$d = -0.0004$"); // math: TeX minus
	assert.equal(fillValues("$\\val{big}$", evaluate), "$1.5\\times 10^{21}$");
	assert.equal(fillValues("\\$ \\val{s}", evaluate), "\\$ 2.5"); // \$ is no math
	assert.throws(() => fillValues("\\val{q}", evaluate), /\\val\{q\}: Undefined symbol q/);
	assert.throws(() => fillValues("\\val{s", evaluate), /missing its closing \}/);
	assert.throws(() => fillValues("\\val{}", evaluate), /needs a formula/);
	assert.throws(() => fillValues("\\val{s, x}", evaluate), /use \\val\{formula\} or \\val\{formula, decimals\}/);
	assert.throws(() => fillValues("\\val{s, 20}", evaluate), /at most 12 decimals/);
	// Commas inside the formula's parentheses belong to the formula.
	const seen: string[] = [];
	fillValues("\\val{max(s, n)} \\val{max(s, n), 1}", (f) => (seen.push(f), 1));
	assert.deepEqual(seen, ["max(s, n)", "max(s, n)"]);
});

test("formatLabelValue", () => {
	assert.equal(formatLabelValue(3), "3");
	assert.equal(formatLabelValue(Math.PI), "3.142");
	assert.equal(formatLabelValue(Math.PI, 3), "3.142");
	assert.equal(formatLabelValue(2, 2), "2.00");
	assert.equal(formatLabelValue(-1.5), "\u22121.5");
	assert.equal(formatLabelValue(-1.5, undefined, true), "-1.5");
	assert.equal(formatLabelValue(1e-15), "0");
	assert.equal(formatLabelValue(NaN), "undefined");
	assert.equal(formatLabelValue(-Infinity), "\u2212∞");
	assert.equal(formatLabelValue(Infinity, undefined, true), "\\infty");
});

test("addSide: later words win per direction", () => {
	const s: LabelSides = { h: null, v: null };
	addSide(s, "above");
	addSide(s, "left");
	addSide(s, "right");
	assert.deepEqual(s, { h: "right", v: "above" });
});

test("lets are not put into quoted text, and text is not a let name", () => {
	const out = expandLets(["let u = x + 1", 'text(u, 2, "u = \\val{u}")', "u^2"]);
	assert.deepEqual(out.errors, []);
	assert.equal(out.lines[1], 'text((x + 1), 2, "u = \\val{u}")');
	assert.equal(out.lines[2], "(x + 1)^2");
	assert.match(expandLets(["let text = 2"]).errors[0].message, /plot variable or keyword/);
});
