// Text on the plot: `text(x, y, "...")` lines, values of formulas in labels (`\val{...}`)
// and the sides a placed label can sit on. Pure string handling, unit-tested without Obsidian.

/** Where a placed label sits relative to its point; unset sides mean centered. */
export interface LabelSides {
	h: "left" | "right" | null;
	v: "above" | "below" | null;
}

export const SIDE_WORDS: ReadonlySet<string> = new Set(["above", "below", "left", "right"]);

/** Adds a side word (`above`, `below`, `left`, `right`) to `sides`; later words win. */
export function addSide(sides: LabelSides, word: string): void {
	if (word === "left" || word === "right") sides.h = word;
	else if (word === "above" || word === "below") sides.v = word;
}

/**
 * `text(x, y, "label")`: the position formulas and the text, or null if the line is not a
 * text line. Throws for a `text(` line that is not of this form. The text may contain any
 * characters, including commas, brackets and the other kind of quote.
 */
export function parseTextCall(body: string): { x: string; y: string; text: string } | null {
	const m = body.match(/^text\s*\(/i);
	if (!m) return null;
	const usage = 'use text(x, y, "label")';
	const s = body.trimEnd();
	if (!s.endsWith(")")) throw new Error(usage);
	const inner = s.slice(m[0].length, -1).trimEnd();
	const quote = inner[inner.length - 1];
	if (quote !== '"' && quote !== "'") throw new Error(usage);
	// The opening quote is the first one that follows the two position formulas and a comma
	// (a prime in f'(2) is not an opening quote).
	for (let open = inner.indexOf(quote); open >= 0 && open < inner.length - 1; open = inner.indexOf(quote, open + 1)) {
		const before = inner.slice(0, open);
		const comma = before.match(/,\s*$/);
		if (!comma) continue;
		const parts = splitTopLevel(before.slice(0, before.length - comma[0].length));
		if (parts.length === 2 && parts.every((p) => p !== "")) {
			return { x: parts[0], y: parts[1], text: inner.slice(open + 1, -1) };
		}
	}
	throw new Error(usage);
}

/**
 * Replaces each `\val{formula}` in a label with the value of the formula, and
 * `\val{formula, n}` with the value rounded to n decimals (a steady width while a slider
 * moves). `evaluate` returns the value; it throws for formulas that can't be evaluated.
 */
export function fillValues(label: string, evaluate: (formula: string) => number): string {
	if (!label.includes("\\val")) return label;
	const re = /\\val\s*\{/g;
	let out = "";
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(label)) !== null) {
		const open = m.index + m[0].length - 1;
		const close = matchingBrace(label, open);
		if (close < 0) throw new Error("\\val{...} is missing its closing }");
		const inner = label.slice(open + 1, close);
		const parts = splitTopLevel(inner);
		let formula = inner.trim();
		let digits: number | undefined;
		if (parts.length === 2 && /^\d+$/.test(parts[1])) {
			formula = parts[0];
			digits = Number(parts[1]);
			if (digits > 12) throw new Error(`\\val{${inner}}: use at most 12 decimals`);
		} else if (parts.length > 1) {
			throw new Error(`\\val{${inner}}: use \\val{formula} or \\val{formula, decimals}`);
		}
		if (formula === "") throw new Error("\\val{} needs a formula, e.g. \\val{a}");
		let v: number;
		try {
			v = evaluate(formula);
		} catch (err) {
			throw new Error(`\\val{${inner}}: ${(err as Error).message}`, { cause: err });
		}
		out += label.slice(last, m.index) + formatLabelValue(v, digits, inMath(label, m.index));
		last = close + 1;
		re.lastIndex = last;
	}
	return out + label.slice(last);
}

/**
 * A value as label text: integers exactly, otherwise 4 significant digits, or `digits`
 * decimals. Plain text gets a real minus sign; math keeps "-" for TeX.
 */
export function formatLabelValue(v: number, digits?: number, math = false): string {
	const minus = math ? "-" : "−";
	if (Number.isNaN(v)) return math ? "\\text{undefined}" : "undefined";
	if (!Number.isFinite(v)) return (v < 0 ? minus : "") + (math ? "\\infty" : "∞");
	let s: string;
	if (digits !== undefined) {
		s = v.toFixed(digits);
		// No "-0.00" for small negative values.
		if (/^-0(\.0*)?$/.test(s)) s = s.slice(1);
	} else if (Math.abs(v) < 1e-12) {
		s = "0";
	} else if (Math.abs(v) >= 1e15) {
		// Beyond what a double holds exactly (F(90), 30!): 4 significant digits, as a power of 10.
		s = Number(v.toPrecision(4)).toExponential();
	} else {
		const r = Math.round(v);
		s = Math.abs(v - r) < 1e-9 * Math.abs(v) ? String(r) : String(Number(v.toPrecision(4)));
	}
	// Exponent form (1e+21, 1.5e-7) as TeX in math.
	if (math) s = s.replace(/e\+?(-?\d+)$/, "\\times 10^{$1}");
	return s.replace(/^-/, minus);
}

/** True if position `at` of a label lies inside $...$ (`\$` is a literal dollar). */
function inMath(label: string, at: number): boolean {
	let math = false;
	for (let i = 0; i < at; i++) {
		if (label[i] === "\\" && label[i + 1] === "$") i++;
		else if (label[i] === "$") math = !math;
	}
	return math;
}

/** Index of the } closing the { at `open`, or -1. */
function matchingBrace(s: string, open: number): number {
	let depth = 0;
	for (let i = open; i < s.length; i++) {
		if (s[i] === "{") depth++;
		else if (s[i] === "}" && --depth === 0) return i;
	}
	return -1;
}

/** Splits at commas outside (), [] and {}; parts are trimmed. */
function splitTopLevel(s: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") depth--;
		else if (c === "," && depth === 0) {
			out.push(s.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(s.slice(start).trim());
	return out;
}
