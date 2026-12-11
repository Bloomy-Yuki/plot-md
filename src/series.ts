// Sums and products over an index, `sum(term, k: a..b)` and `prod(term, k: a..b)`, and
// sequences of plot objects, `seq(object, n: a..b)`.
//
// A sum is written into formulas as `__sum(term, k, a, b)` (see rewriteSeries), which the
// native evaluators (fastfn.ts, fastcomplex.ts) and the series arithmetic (calculus.ts) run
// as loops. For mathjs, compileWithSeries turns it into `__series.sum(...)`: mathjs passes
// the arguments of an object's method unevaluated when the method is marked rawArgs, so
// the term can be evaluated once per index value.
// (Self-contained, like the other leaf modules, so the tests can load it directly.)

import {
	AccessorNode,
	ConstantNode,
	FunctionNode,
	IndexNode,
	SymbolNode,
	type EvalFunction,
	type MathNode,
} from "mathjs";

/** A sum or product with more terms than this is refused (it would freeze the note). */
export const MAX_SERIES_TERMS = 100000;
/** A seq line draws at most this many objects. */
export const MAX_SEQ_OBJECTS = 1000;

/** Plot variables: never an index of sum, prod or seq. */
const PLOT_VARIABLES = new Set(["x", "y", "z", "t"]);

/**
 * Number of index values a, a + 1, … up to b (b counts if it is reached up to rounding,
 * so a slider at 3.9999999 still gives 4); 0 if b < a, -1 if a bound is NaN.
 * The same function is in fastfn.ts, fastcomplex.ts and calculus.ts.
 */
export function seriesCount(a: number, b: number): number {
	if (Number.isNaN(a) || Number.isNaN(b)) return -1;
	if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error("sum and prod need finite bounds");
	const span = b - a + 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
	if (span < 0) return 0;
	const count = Math.floor(span) + 1;
	if (count > MAX_SERIES_TERMS) throw new Error(`sum and prod take at most ${MAX_SERIES_TERMS} terms`);
	return count;
}

/** The parts of `name(…, k: a..b)`: the other arguments, the index and the two bounds. */
export interface BindingCall {
	/** Start and end (exclusive) of the call in the text, from its name to its ")". */
	start: number;
	end: number;
	name: string;
	/** The arguments before the binding (for sum, prod and seq: just one). */
	args: string[];
	index: string;
	from: string;
	to: string;
}

/**
 * Finds calls `fname(arg, k: a..b)` for the given function names, outermost first, left to
 * right. Throws for a call that has the `k:` form but no `a..b` range or a bad index.
 */
export function findBindingCalls(text: string, names: ReadonlySet<string>): BindingCall[] {
	const out: BindingCall[] = [];
	const re = /[A-Za-z_][A-Za-z0-9_]*/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		const name = m[0];
		const prev = m.index > 0 ? text[m.index - 1] : "";
		// a.sum(...) is a method, not ours; 2sum(...) is 2 times a sum.
		if (!names.has(name) || prev === ".") continue;
		let open = m.index + name.length;
		while (text[open] === " " || text[open] === "\t") open++;
		if (text[open] !== "(") continue;
		const close = matchingParen(text, open);
		if (close < 0) continue;
		const parts = splitTopLevel(text.slice(open + 1, close));
		const binding = parts.length >= 2 ? parts[parts.length - 1].match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]*)$/) : null;
		if (!binding) continue;
		const range = splitRange(binding[2]);
		if (!range) throw new Error(`write ${name}(…, ${binding[1]}: a..b), with two dots between the bounds`);
		const index = binding[1];
		if (PLOT_VARIABLES.has(index)) {
			throw new Error(`${index} is a plot variable; use another name for the index of ${name}, like k or n`);
		}
		out.push({ start: m.index, end: close + 1, name, args: parts.slice(0, -1), index, from: range[0], to: range[1] });
		// Calls inside this one are found by the caller when it handles the arguments.
		re.lastIndex = close + 1;
	}
	return out;
}

const SERIES_NAMES: ReadonlySet<string> = new Set(["sum", "prod"]);

/**
 * `sum(term, k: a..b)` → `__sum(term, k, a, b)`, and the same for prod, also nested and
 * inside the bounds. Other calls of sum and prod (mathjs' sum(1:5)) stay as they are.
 */
export function rewriteSeries(text: string): string {
	if (!/(?:sum|prod)\s*\(/.test(text)) return text;
	let out = "";
	let last = 0;
	for (const call of findBindingCalls(text, SERIES_NAMES)) {
		if (call.args.length !== 1 || call.args[0] === "") {
			throw new Error(`write ${call.name}(term, ${call.index}: a..b)`);
		}
		const term = rewriteSeries(call.args[0]);
		const from = rewriteSeries(call.from);
		const to = rewriteSeries(call.to);
		// A space before the name, so `2sum(...)` stays a product.
		out += `${text.slice(last, call.start)} __${call.name}(${term}, ${call.index}, ${from}, ${to})`;
		last = call.end;
	}
	return out + text.slice(last);
}

/** Indices of the __sum and __prod calls in rewritten text: names that are values there. */
export function seriesIndexNames(text: string): Set<string> {
	const out = new Set<string>();
	for (const m of text.matchAll(/__(?:sum|prod)\(/g)) {
		const open = (m.index ?? 0) + m[0].length - 1;
		const close = matchingParen(text, open);
		if (close < 0) continue;
		const parts = splitTopLevel(text.slice(open + 1, close));
		if (parts.length === 4 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(parts[1])) out.add(parts[1]);
	}
	return out;
}

/** `seq(object, n: a..b)` as a whole line body: its parts, or null for other lines. */
export function parseSeqCall(body: string): BindingCall | null {
	const s = body.trim();
	if (!/^seq\s*\(/.test(s)) return null;
	const calls = findBindingCalls(s, new Set(["seq"]));
	const call = calls[0];
	if (!call || call.start !== 0 || call.end !== s.length) throw new Error("write seq(object, n: a..b)");
	if (call.args.length !== 1 || call.args[0] === "") throw new Error(`write seq(object, ${call.index}: a..b)`);
	return call;
}

// ---------------------------------------------------------------------------------------
// mathjs: __sum(term, k, a, b) as a method with unevaluated arguments
// ---------------------------------------------------------------------------------------

type Node = MathNode & { fn?: MathNode & { name?: string }; args?: MathNode[]; name?: string };

const isSeriesNode = (n: MathNode): boolean => {
	const t = n as Node;
	return t.type === "FunctionNode" && (t.fn?.name === "__sum" || t.fn?.name === "__prod");
};

/**
 * node.compile(), with each __sum and __prod call turned into a call of the rawArgs
 * methods in SERIES_SCOPE. Sums nested in a term are turned when the term is compiled.
 */
export function compileWithSeries(node: MathNode): EvalFunction {
	let found = false;
	node.traverse((n) => {
		if (isSeriesNode(n)) found = true;
	});
	if (!found) return node.compile();
	const turned = node.transform((n) => {
		if (!isSeriesNode(n)) return n;
		const name = (n as Node).fn?.name === "__sum" ? "sum" : "prod";
		const method = new AccessorNode(new SymbolNode("__series"), new IndexNode([new ConstantNode(name)], true));
		return new FunctionNode(method, (n as Node).args ?? []);
	});
	return turned.compile();
}

const compiledTerms = new WeakMap<MathNode, EvalFunction>();
function compiledOf(node: MathNode): EvalFunction {
	let c = compiledTerms.get(node);
	if (!c) {
		c = compileWithSeries(node);
		compiledTerms.set(node, c);
	}
	return c;
}

/** The scope mathjs passes on (a Map-like object), with the index on top. */
class IndexScope {
	value = 0;
	private name: string;
	private parent: MapLike;
	constructor(parent: MapLike, name: string) {
		this.parent = parent;
		this.name = name;
	}
	get(key: string): unknown {
		return key === this.name ? this.value : this.parent.get(key);
	}
	has(key: string): boolean {
		return key === this.name || this.parent.has(key);
	}
	set(key: string, value: unknown): this {
		this.parent.set(key, value);
		return this;
	}
	keys(): IterableIterator<string> {
		const names = new Set<string>(this.parent.keys());
		names.add(this.name);
		return names.values();
	}
}

interface MapLike {
	get(key: string): unknown;
	has(key: string): boolean;
	set(key: string, value: unknown): unknown;
	keys(): Iterable<string>;
}

interface MathFns {
	add(a: unknown, b: unknown): unknown;
	multiply(a: unknown, b: unknown): unknown;
}

function bound(v: unknown, what: string): number {
	if (typeof v === "number") return v;
	if (typeof v === "boolean") return v ? 1 : 0;
	if (v && typeof v === "object" && "im" in v && "re" in v && (v as { im: number }).im === 0) {
		return (v as { re: number }).re;
	}
	throw new Error(`the ${what} bound of sum or prod must be a real number`);
}

function rawSeries(product: boolean) {
	const fn = (args: MathNode[], math: MathFns, scope: MapLike): unknown => {
		const index = args[1] as Node;
		if (args.length !== 4 || index.type !== "SymbolNode" || !index.name) {
			throw new Error(`write ${product ? "prod" : "sum"}(term, k: a..b)`);
		}
		const a = bound(compiledOf(args[2]).evaluate(scope), "lower");
		const b = bound(compiledOf(args[3]).evaluate(scope), "upper");
		const count = seriesCount(a, b);
		if (count < 0) return NaN;
		const term = compiledOf(args[0]);
		const inner = new IndexScope(scope, index.name);
		let acc: unknown = product ? 1 : 0;
		for (let i = 0; i < count; i++) {
			inner.value = a + i;
			const v: unknown = term.evaluate(inner);
			if (typeof acc === "number" && typeof v === "number") acc = product ? acc * v : acc + v;
			else acc = product ? math.multiply(acc, v) : math.add(acc, v);
		}
		return acc;
	};
	fn.rawArgs = true;
	return fn;
}

/** Scope entry for mathjs evaluation: `__series.sum` and `__series.prod`. */
export const SERIES_SCOPE: Record<string, unknown> = {
	__series: { sum: rawSeries(false), prod: rawSeries(true) },
};

// ---------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------

/** `a..b` split at its first top-level `..`, or null. */
function splitRange(s: string): [string, string] | null {
	let depth = 0;
	for (let i = 0; i < s.length - 1; i++) {
		const c = s[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") depth--;
		else if (depth === 0 && c === "." && s[i + 1] === ".") {
			const from = s.slice(0, i).trim();
			const to = s.slice(i + 2).trim();
			return from && to ? [from, to] : null;
		}
	}
	return null;
}

/** Index of the ) closing the ( at `open`, or -1. */
function matchingParen(s: string, open: number): number {
	let depth = 0;
	for (let i = open; i < s.length; i++) {
		const c = s[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") {
			depth--;
			if (depth === 0) return c === ")" ? i : -1;
		}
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
