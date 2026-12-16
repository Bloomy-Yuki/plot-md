// Native evaluation of plain real-valued formulas.
//
// mathjs evaluates every node through typed-function dispatch and a fresh scope map,
// which costs about a microsecond per call. Heatmaps, regions and contours evaluate a
// formula ~10^5 times per frame, so slider animations spend nearly all their time there.
// This module turns a mathjs expression tree built from numbers, variables, arithmetic,
// comparisons, conditionals, common elementary functions, the plugin's special functions
// and the block's own functions into a tree of JS closures. Anything else (matrices,
// units, strings, complex constants…) is not translated, and the caller keeps using mathjs.
//
// Sums and products (`__sum(term, k, a, b)`, see series.ts) run as loops: the index is a
// variable cell, and the parts of the term that don't use it are computed once per
// evaluation instead of once per term.
//
// Two ways back to mathjs keep results and errors identical to it:
// - NATIVE_FALLBACK: a variable is not a plain number (a complex z, a function, missing),
//   so the formula as a whole is better evaluated by mathjs from now on.
// - POINT_FALLBACK: only this evaluation needs mathjs, e.g. sqrt(x) at x < 0 under abs(),
//   where mathjs would go through a complex number and come back real.

import {
	ceil as mCeil,
	factorial as mFactorial,
	fix as mFix,
	floor as mFloor,
	gamma as mGamma,
	mod as mMod,
	round as mRound,
	type MathNode,
} from "mathjs";

/** Thrown when a native function cannot answer exactly like mathjs would. */
class NativeFallback extends Error {
	constructor(message: string) {
		super(message);
		this.name = "NativeFallback";
	}
}

/** The formula needs mathjs (one shared instance: no new error object, or stack trace, per pixel). */
export const NATIVE_FALLBACK: Error = new NativeFallback("evaluate with mathjs");
/** This one evaluation needs mathjs; later ones may stay native. */
export const POINT_FALLBACK: Error = new NativeFallback("evaluate this point with mathjs");

export type NativeFn = (scope: Record<string, unknown>) => number;

/**
 * Functions with a new value at every call (random numbers, see random.ts). A subtree that
 * calls one is never shared with an equal one, hoisted out of a sum or kept for the frame.
 */
export const IMPURE_FUNCTIONS: ReadonlySet<string> = new Set(["random", "randomInt", "randn"]);

export interface NativeOptions {
	/**
	 * Functions of the plugin that take and return plain numbers (laguerre, erf, …). They are
	 * called directly; a result that is not a number sends the point to mathjs.
	 */
	functions?: Record<string, (...args: never[]) => unknown>;
	/**
	 * The value may be used by a caller that turns complex numbers back into real ones (the
	 * body of a user function, called inside abs(…)). Where mathjs would produce a complex
	 * number, the evaluation goes to mathjs instead of returning NaN.
	 */
	sensitive?: boolean;
	/**
	 * Calls in tail position of a recursive definition (see tailCalls in recurrence.ts): instead
	 * of calling, they put their arguments into `state.args` and return 0, and the definition
	 * runs the next step itself (a loop instead of a recursion).
	 */
	tail?: TailCalls;
	/**
	 * Variables kept in cells instead of the call scope (the parameters of a recursive
	 * definition): read directly, before the call scope and the block.
	 */
	cells?: ReadonlyMap<string, { v: number }>;
}

export interface TailCalls {
	nodes: ReadonlySet<unknown>;
	state: { args: unknown[] | null };
}

const CONSTANTS: Record<string, number> = {
	pi: Math.PI,
	PI: Math.PI,
	e: Math.E,
	E: Math.E,
	tau: 2 * Math.PI,
	phi: (1 + Math.sqrt(5)) / 2,
	Infinity: Infinity,
	NaN: NaN,
};

/** A sum or product with more terms than this is refused (as in series.ts). */
const MAX_SERIES_TERMS = 100000;

/**
 * Number of index values a, a + 1, … up to b (b included up to rounding); 0 if b < a,
 * -1 if a bound is NaN. The same function as in series.ts, fastcomplex.ts and calculus.ts.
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

const FACTORIALS: number[] = [];
/** n! as mathjs gives it (gamma(n + 1)); whole numbers from a table, as in sum(x^k/k!, ...). */
export function factorial(n: number): number {
	if (Number.isInteger(n) && n >= 0 && n <= 170) return (FACTORIALS[n] ??= mFactorial<number>(n));
	return mFactorial<number>(n);
}

const fallback = (): never => {
	throw NATIVE_FALLBACK;
};

// mathjs' own number versions for functions with rounding-tolerance or sign rules.
const num1 = (f: (x: number) => unknown) => (x: number) => f(x) as number;

const UNARY: Record<string, (x: number) => number> = {
	sin: Math.sin,
	cos: Math.cos,
	tan: Math.tan,
	sec: (x) => 1 / Math.cos(x),
	csc: (x) => 1 / Math.sin(x),
	cot: (x) => 1 / Math.tan(x),
	asin: Math.asin,
	acos: Math.acos,
	atan: Math.atan,
	sinh: Math.sinh,
	cosh: Math.cosh,
	tanh: Math.tanh,
	asinh: Math.asinh,
	acosh: Math.acosh,
	atanh: Math.atanh,
	exp: Math.exp,
	expm1: Math.expm1,
	log: Math.log,
	log10: Math.log10,
	log2: Math.log2,
	log1p: Math.log1p,
	sqrt: Math.sqrt,
	cbrt: Math.cbrt,
	abs: Math.abs,
	sign: Math.sign,
	square: (x) => x * x,
	cube: (x) => x * x * x,
	floor: num1(mFloor),
	ceil: num1(mCeil),
	round: num1(mRound),
	fix: num1(mFix),
	gamma: num1(mGamma),
	factorial,
};

/** Where mathjs' number version of a function returns a complex number instead. */
const COMPLEX_DOMAIN: Record<string, (x: number) => boolean> = {
	sqrt: (x) => x < 0,
	log: (x) => x < 0,
	log10: (x) => x < 0,
	log2: (x) => x < 0,
	log1p: (x) => x < -1,
	asin: (x) => x < -1 || x > 1,
	acos: (x) => x < -1 || x > 1,
	acosh: (x) => x < 1,
	atanh: (x) => x < -1 || x > 1,
};

/** Functions whose result is real even for a complex argument: their arguments are sensitive. */
const REALIZING = new Set(["abs", "hypot"]);

const BINARY: Record<string, (a: number, b: number) => number> = {
	add: (a, b) => a + b,
	subtract: (a, b) => a - b,
	multiply: (a, b) => a * b,
	divide: (a, b) => a / b,
	pow: Math.pow,
	mod: (a, b) => mMod(a, b),
	atan2: Math.atan2,
	log: (a, b) => Math.log(a) / Math.log(b),
};

const VARIADIC: Record<string, (...xs: number[]) => number> = {
	min: Math.min,
	max: Math.max,
	hypot: Math.hypot,
};

// mathjs compares numbers with a tolerance (config relTol 1e-12, absTol 1e-15).
function nearlyEqual(a: number, b: number): boolean {
	if (Number.isNaN(a) || Number.isNaN(b)) return false;
	if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
	if (a === b) return true;
	return Math.abs(a - b) <= Math.max(1e-12 * Math.max(Math.abs(a), Math.abs(b)), 1e-15);
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
	smaller: (a, b) => a < b && !nearlyEqual(a, b),
	smallerEq: (a, b) => a <= b || nearlyEqual(a, b),
	larger: (a, b) => a > b && !nearlyEqual(a, b),
	largerEq: (a, b) => a >= b || nearlyEqual(a, b),
	equal: (a, b) => nearlyEqual(a, b),
	unequal: (a, b) => !nearlyEqual(a, b),
};

/**
 * Translates `node` into a native function, or returns null if it uses anything
 * outside the supported subset. Symbols are looked up at call time in the call scope,
 * then `blockScope`, then the mathjs constants. Functions are, in this order, the
 * block's own (`f(x) = ...`, looked up at call time), `opts.functions`, then built-ins.
 */
export function nativeReal(node: MathNode, blockScope: Record<string, unknown>, opts: NativeOptions = {}): NativeFn | null {
	try {
		const ids = subtreeIds(node);
		const b = new Builder(blockScope, opts.functions ?? {}, ids, repeatedSubtrees(node, ids), freeSymbols(node), impureSubtrees(node), opts.tail, opts.cells);
		const fn = b.build(node, opts.sensitive === true);
		// A comparison as the whole formula: mathjs answers true/false, which is not a value to plot.
		if (b.isBool(fn)) return null;
		if (!b.usesCache) return fn;
		// Each evaluation gets a new generation, so cached subexpressions are computed afresh.
		// A recursive user function re-enters while the outer evaluation is still running:
		// the outer generation comes back afterwards, and slots the inner call overwrote no
		// longer match it, so they are computed again.
		return (s) => {
			const outer = b.generation;
			b.generation = ++b.lastGeneration;
			try {
				return fn(s);
			} finally {
				b.generation = outer;
			}
		};
	} catch {
		return null;
	}
}

/**
 * Numbers subtrees so that equal subtrees (same operators, functions, symbols and constants)
 * get the same id, in one pass (hash-consing; no text of whole subtrees).
 */
function subtreeIds(root: MathNode): Map<MathNode, number> {
	const ids = new Map<MathNode, number>();
	const table = new Map<string, number>();
	const visit = (n: MathNode): number => {
		const t = n as Node;
		if (t.type === "ParenthesisNode") {
			const id = visit(t.content as MathNode);
			ids.set(n, id);
			return id;
		}
		const kids = children(t).map(visit);
		const head = isImpureCall(t)
			? `!${table.size}` // random(): never equal to another call, so neither is its subtree
			: t.type === "ConstantNode"
				? `c${String(t.value)}`
				: t.type === "SymbolNode"
					? `s${String(t.name)}`
					: t.type === "OperatorNode"
						? `o${String(t.fn)}`
						: t.type === "FunctionNode"
							? `f${String((t.fn as Node | undefined)?.name)}`
							: t.type === "RelationalNode"
								? `r${(t.conditionals ?? []).join(",")}`
								: t.type === "ConditionalNode"
									? "?"
									: `${t.type}#${table.size}`; // other kinds: never shared
		const key = `${head}(${kids.join(",")})`;
		let id = table.get(key);
		if (id === undefined) {
			id = table.size;
			table.set(key, id);
		}
		ids.set(n, id);
		return id;
	};
	visit(root);
	return ids;
}

/**
 * Subexpressions that occur more than once (`let` puts its formula in at every use, so
 * `rho` in a let function becomes the same `8 sqrt(x^2 + y^2)` many times): computed
 * once per evaluation. Returns the node ids (see subtreeIds) worth caching.
 */
function repeatedSubtrees(node: MathNode, ids: Map<MathNode, number>): Set<number> {
	const counts = new Map<number, number>();
	const visit = (n: MathNode) => {
		const t = n as Node;
		if (t.type === "ParenthesisNode") return visit(t.content as MathNode);
		if (t.type === "OperatorNode" || t.type === "FunctionNode" || t.type === "ConditionalNode") {
			const id = ids.get(n) as number;
			const seen = counts.get(id) ?? 0;
			counts.set(id, seen + 1);
			// The inside of a repeated subtree is cached with it; count it once.
			if (seen > 0) return;
		}
		for (const child of children(t)) visit(child);
	};
	visit(node);
	return new Set([...counts].filter(([, c]) => c > 1).map(([k]) => k));
}

function children(n: Node): MathNode[] {
	switch (n.type) {
		case "OperatorNode":
		case "FunctionNode":
			return n.args ?? [];
		case "ConditionalNode":
			return [n.condition, n.trueExpr, n.falseExpr].filter((c): c is MathNode => !!c);
		case "RelationalNode":
			return n.params ?? [];
		case "ParenthesisNode":
			return n.content ? [n.content] : [];
		default:
			return [];
	}
}

/** A call of random(), randomInt() or randn(). */
function isImpureCall(n: Node): boolean {
	if (n.type !== "FunctionNode") return false;
	const name = (n.fn as Node | undefined)?.name;
	return name !== undefined && IMPURE_FUNCTIONS.has(name);
}

/** Subtrees that call random() or another impure function somewhere inside. */
function impureSubtrees(root: MathNode): ReadonlySet<MathNode> {
	const out = new Set<MathNode>();
	const visit = (n: MathNode): boolean => {
		let impure = isImpureCall(n as Node);
		for (const child of children(n as Node)) if (visit(child)) impure = true;
		if (impure) out.add(n);
		return impure;
	};
	visit(root);
	return out;
}

/** A sum or product call __sum(term, k, a, b) / __prod(...) with a plain index. */
function isSeries(n: Node): boolean {
	if (n.type !== "FunctionNode") return false;
	const name = (n.fn as Node | undefined)?.name;
	return (name === "__sum" || name === "__prod") && n.args?.length === 4 && n.args[1].type === "SymbolNode";
}

/** Names of the variables each subtree reads (a sum's index counts only outside the sum). */
function freeSymbols(root: MathNode): Map<MathNode, ReadonlySet<string>> {
	const out = new Map<MathNode, ReadonlySet<string>>();
	const visit = (n: MathNode): ReadonlySet<string> => {
		const t = n as Node;
		let names: Set<string>;
		if (t.type === "SymbolNode") names = new Set([t.name as string]);
		else if (isSeries(t)) {
			const [term, index, lo, hi] = t.args as MathNode[];
			names = new Set([...visit(lo), ...visit(hi)]);
			const own = (index as Node).name;
			for (const name of visit(term)) if (name !== own) names.add(name);
		} else {
			names = new Set();
			for (const child of children(t)) for (const name of visit(child)) names.add(name);
		}
		out.set(n, names);
		return names;
	};
	visit(root);
	return out;
}

/** Node kinds worth caching: they compute something. */
const COMPOUND = new Set(["OperatorNode", "FunctionNode", "ConditionalNode", "RelationalNode"]);

/** The index of a sum or product while its term runs: a cell the loop writes. */
interface Binder {
	name: string;
	v: number;
	/** Changes whenever v does (and when the loop ends), so cached values that used v expire. */
	version: number;
	uid: number;
}

class Unsupported extends Error {}

const has = (table: object, key: string): boolean => Object.getOwnPropertyDescriptor(table, key) !== undefined;

type Node = MathNode & {
	value?: unknown;
	name?: string;
	fn?: string | MathNode;
	op?: string;
	args?: MathNode[];
	content?: MathNode;
	condition?: MathNode;
	trueExpr?: MathNode;
	falseExpr?: MathNode;
	conditionals?: string[];
	params?: MathNode[];
};

class Builder {
	private block: Record<string, unknown>;
	private functions: Record<string, (...args: never[]) => unknown>;
	private tail: TailCalls | undefined;
	private cells: ReadonlyMap<string, { v: number }> | undefined;
	/** Closures whose value is true/false (as 1/0), like mathjs comparisons. */
	private bools = new WeakSet<NativeFn>();
	/** Closures that return a fixed number (folded constants like `2(2) + 1`). */
	private consts = new Map<NativeFn, number>();
	/** Closures that read a cell (a parameter of a definition, the index of a sum): read directly. */
	private reads = new Map<NativeFn, { v: number }>();
	private ids: Map<MathNode, number>;
	private repeated: Set<number>;
	private cached = new Map<string, NativeFn>();
	private free: Map<MathNode, ReadonlySet<string>>;
	/** Subtrees that call random() and the like: computed every time (see IMPURE_FUNCTIONS). */
	private impure: ReadonlySet<MathNode>;
	/** Indices of the sums and products around the node being built, innermost last. */
	private binders: Binder[] = [];
	private lastUid = 0;
	private lastVersion = 0;
	/** Building inside a subtree cached as a whole: its parts need no cache of their own. */
	private inCached = false;
	/** Building inside a subtree kept for the whole frame (see frameNames): no second one inside. */
	private inFrame = false;
	usesCache = false;
	/** The evaluation running now; cached values from other generations are stale. */
	generation = 0;
	lastGeneration = 0;

	constructor(
		block: Record<string, unknown>,
		functions: Record<string, (...args: never[]) => unknown>,
		ids: Map<MathNode, number>,
		repeated: Set<number>,
		free: Map<MathNode, ReadonlySet<string>>,
		impure: ReadonlySet<MathNode>,
		tail?: TailCalls,
		cells?: ReadonlyMap<string, { v: number }>
	) {
		this.tail = tail;
		this.cells = cells;
		this.block = block;
		this.functions = functions;
		this.ids = ids;
		this.repeated = repeated;
		this.free = free;
		this.impure = impure;
	}

	/** The indices `node` reads, innermost first (an inner index hides an outer one of the same name). */
	private boundRefs(node: MathNode): Binder[] {
		const free = this.free.get(node);
		if (!free || free.size === 0 || this.binders.length === 0) return [];
		const out: Binder[] = [];
		const seen = new Set<string>();
		for (let i = this.binders.length - 1; i >= 0; i--) {
			const b = this.binders[i];
			if (seen.has(b.name)) continue;
			seen.add(b.name);
			if (free.has(b.name)) out.push(b);
		}
		return out;
	}

	isBool(fn: NativeFn): boolean {
		return this.bools.has(fn);
	}

	private read(cell: { v: number }): NativeFn {
		const fn: NativeFn = () => cell.v;
		this.reads.set(fn, cell);
		return fn;
	}

	private constant(v: number): NativeFn {
		const fn: NativeFn = () => v;
		this.consts.set(fn, v);
		return fn;
	}

	/** Arithmetic on constants only is done once, here. */
	private fold(args: NativeFn[], fn: NativeFn): NativeFn {
		if (args.length === 0 || !args.every((a) => this.consts.has(a))) return fn;
		try {
			return this.constant(fn({}));
		} catch {
			// e.g. (-8)^(1/3), which mathjs answers with a complex number: keep it a run-time step.
			return fn;
		}
	}

	private bool(fn: NativeFn): NativeFn {
		this.bools.add(fn);
		return fn;
	}

	/**
	 * `sensitive`: a complex intermediate value could become real again above this node.
	 *
	 * Two kinds of subexpressions are computed once and then read from a cache: repeated ones
	 * (the same formula several times, as after `let`), and, in the term of a sum or product,
	 * those that don't use its index (hoisted out of the loop). A cached value holds for the
	 * current evaluation and, if it uses indices of sums around it, until the innermost of
	 * them changes.
	 */
	build(node: MathNode, sensitive: boolean): NativeFn {
		// A tail call hands back its arguments every time it runs: never a cached value.
		if (node.type === "ParenthesisNode" || this.tail?.nodes.has(node)) return this.buildNode(node, sensitive);
		const frame = this.frameNames(node);
		if (frame) return this.frameValue(node, sensitive, frame);
		const id = this.ids.get(node);
		const repeated = id !== undefined && this.repeated.has(id);
		const top = this.binders[this.binders.length - 1];
		if (!repeated && (top === undefined || this.inCached || !COMPOUND.has(node.type))) {
			return this.buildNode(node, sensitive);
		}
		const refs = this.boundRefs(node);
		// random() inside a sum is drawn for every term, even though it doesn't use the index.
		const loopInvariant = top !== undefined && !refs.includes(top) && !this.impure.has(node);
		if (!repeated && !loopInvariant) return this.buildNode(node, sensitive);

		// Equal subtrees share a slot only if their indices are the same variables.
		const slot = `${sensitive ? "s" : "n"}${id}${refs.length ? "@" + refs.map((r) => r.uid).join(".") : ""}`;
		if (repeated) {
			const done = this.cached.get(slot);
			if (done) return done;
		}
		const wasCached = this.inCached;
		// The parts of a cached subtree are computed only when it is; they don't need caches
		// of their own, unless they are hoisted from a loop inside it (see series).
		if (loopInvariant) this.inCached = true;
		let inner: NativeFn;
		try {
			inner = this.buildNode(node, sensitive);
		} finally {
			this.inCached = wasCached;
		}
		if (this.consts.has(inner)) return inner;
		const dep = refs[0];
		let gen = -1;
		let ver = -1;
		let value = 0;
		const fn: NativeFn = dep
			? (s) => {
					if (gen === this.generation && ver === dep.version) return value;
					value = inner(s);
					gen = this.generation;
					ver = dep.version;
					return value;
				}
			: (s) => {
					if (gen === this.generation) return value;
					value = inner(s);
					gen = this.generation;
					return value;
				};
		if (this.isBool(inner)) this.bools.add(fn);
		if (repeated) this.cached.set(slot, fn);
		this.usesCache = true;
		return fn;
	}

	/**
	 * The names a subtree reads, if they are all sliders, parameters of the block or constants
	 * (`fade(abs(s - 1))` in a heatmap): its value is the same at every point of the frame.
	 * Null for subtrees that read a point variable, an index of a sum or a parameter of a
	 * definition, and for cheap ones, where checking would cost as much as computing.
	 */
	private frameNames(node: MathNode): string[] | null {
		if (this.inFrame || !COMPOUND.has(node.type) || this.impure.has(node)) return null;
		const free = this.free.get(node);
		if (!free || free.size === 0) return null;
		for (const name of free) {
			if (this.binders.some((b) => b.name === name) || this.cells?.has(name)) return null;
			const v = this.block[name];
			if (typeof v !== "number" && !(v === undefined && has(CONSTANTS, name))) return null;
		}
		if (this.tail && containsAny(node, this.tail.nodes)) return null;
		return cost(node) >= 3 ? [...free] : null;
	}

	/**
	 * A subtree whose names are all fixed for the frame (see frameNames): computed once, and
	 * again only when one of its names has another value in the block, or is given by the
	 * point itself (a slider t in a curve of t).
	 */
	private frameValue(node: MathNode, sensitive: boolean, names: string[]): NativeFn {
		const wasFrame = this.inFrame;
		const wasCached = this.inCached;
		this.inFrame = true;
		this.inCached = true;
		let inner: NativeFn;
		try {
			inner = this.buildNode(node, sensitive);
		} finally {
			this.inFrame = wasFrame;
			this.inCached = wasCached;
		}
		if (this.consts.has(inner)) return inner;
		const block = this.block;
		const count = names.length;
		const seen = new Array<unknown>(count);
		let valid = false;
		let value = 0;
		const fn: NativeFn = (s) => {
			if (valid) {
				let i = 0;
				while (i < count && s[names[i]] === undefined && block[names[i]] === seen[i]) i++;
				if (i === count) return value;
			}
			const v = inner(s);
			valid = true;
			for (let i = 0; i < count; i++) {
				if (s[names[i]] !== undefined) valid = false;
				seen[i] = block[names[i]];
			}
			value = v;
			return v;
		};
		if (this.isBool(inner)) this.bools.add(fn);
		return fn;
	}

	/**
	 * __sum(term, k, a, b) and __prod(...): a loop over k = a, a + 1, … ≤ b. The index is a
	 * cell; parts of the term without k are cached once per evaluation (see build).
	 */
	private series(product: boolean, nodes: MathNode[], sensitive: boolean): NativeFn {
		const index = (nodes[1] as Node).name as string;
		const lo = this.build(nodes[2], true);
		const hi = this.build(nodes[3], true);
		const binder: Binder = { name: index, v: 0, version: 0, uid: ++this.lastUid };
		const wasCached = this.inCached;
		this.binders.push(binder);
		// A loop inside a cached subtree: its own invariant parts are worth hoisting again.
		this.inCached = false;
		let term: NativeFn;
		try {
			term = this.build(nodes[0], sensitive);
		} finally {
			this.binders.pop();
			this.inCached = wasCached;
		}
		const next = () => ++this.lastVersion;
		const loop: NativeFn = product
			? (s) => {
					const a = lo(s);
					const count = seriesCount(a, hi(s));
					if (count < 0) return NaN;
					// A recursive user function may run this loop again inside a term: put the
					// outer index back afterwards.
					const saved = binder.v;
					let acc = 1;
					try {
						for (let i = 0; i < count; i++) {
							binder.v = a + i;
							binder.version = next();
							acc *= term(s);
						}
					} finally {
						binder.v = saved;
						binder.version = next();
					}
					return acc;
				}
			: (s) => {
					const a = lo(s);
					const count = seriesCount(a, hi(s));
					if (count < 0) return NaN;
					const saved = binder.v;
					let acc = 0;
					try {
						for (let i = 0; i < count; i++) {
							binder.v = a + i;
							binder.version = next();
							acc += term(s);
						}
					} finally {
						binder.v = saved;
						binder.version = next();
					}
					return acc;
				};
		// Fixed bounds and a term of the index alone (sum(1/k^2, k: 1..50)): computed once, here.
		const termNames = this.free.get(nodes[0]) ?? new Set<string>();
		if (
			this.consts.has(lo) &&
			this.consts.has(hi) &&
			!this.impure.has(nodes[0]) &&
			[...termNames].every((name) => name === index)
		) {
			try {
				return this.constant(loop({}));
			} catch {
				return loop;
			}
		}
		return loop;
	}

	private buildNode(node: MathNode, sensitive: boolean): NativeFn {
		const n = node as Node;
		const block = this.block;
		switch (node.type) {
			case "ConstantNode": {
				const v = n.value;
				if (typeof v !== "number") throw new Unsupported();
				return this.constant(v);
			}
			case "ParenthesisNode": {
				const inner = this.build(n.content as MathNode, sensitive);
				return inner;
			}
			case "SymbolNode": {
				const name = n.name as string;
				for (let i = this.binders.length - 1; i >= 0; i--) {
					const binder = this.binders[i];
					if (binder.name === name) return this.read(binder);
				}
				const cell = this.cells?.get(name);
				if (cell) return this.read(cell);
				const constant = has(CONSTANTS, name) ? CONSTANTS[name] : undefined;
				return (s) => {
					const v = s[name];
					if (typeof v === "number") return v;
					if (v !== undefined) return fallback();
					const b = block[name];
					if (typeof b === "number") return b;
					if (b !== undefined || constant === undefined) return fallback();
					return constant;
				};
			}
			case "ConditionalNode": {
				const test = this.build(n.condition as MathNode, true);
				const a = this.build(n.trueExpr as MathNode, sensitive);
				const b = this.build(n.falseExpr as MathNode, sensitive);
				if (this.isBool(a) !== this.isBool(b)) throw new Unsupported();
				// mathjs: a number condition is true unless it is 0 or NaN.
				const fn: NativeFn = (s) => (test(s) ? a(s) : b(s));
				return this.isBool(a) ? this.bool(fn) : fn;
			}
			case "RelationalNode": {
				const params = (n.params ?? []).map((p) => this.build(p, true));
				const tests = (n.conditionals ?? []).map((c) => {
					if (!has(COMPARE, c)) throw new Unsupported();
					return COMPARE[c];
				});
				return this.bool((s) => {
					let rhs = params[0](s);
					for (let i = 0; i < tests.length; i++) {
						const lhs = rhs;
						rhs = params[i + 1](s);
						if (!tests[i](lhs, rhs)) return 0;
					}
					return 1;
				});
			}
			case "OperatorNode":
				return this.operator(n, sensitive);
			case "FunctionNode":
				return this.call(n, sensitive);
			default:
				throw new Unsupported();
		}
	}

	private operator(n: Node, sensitive: boolean): NativeFn {
		const op = n.fn as string;
		const nodes = n.args ?? [];
		if (has(COMPARE, op) && nodes.length === 2) {
			const [a, b] = nodes.map((x) => this.build(x, true));
			const test = COMPARE[op];
			const ra = this.reads.get(a);
			const cb = this.consts.get(b);
			if (ra && cb !== undefined) return this.bool(() => (test(ra.v, cb) ? 1 : 0));
			return this.bool((s) => (test(a(s), b(s)) ? 1 : 0));
		}
		if ((op === "and" || op === "or" || op === "xor") && nodes.length === 2) {
			const [a, b] = nodes.map((x) => this.build(x, true));
			if (op === "and") return this.bool((s) => (a(s) && b(s) ? 1 : 0));
			if (op === "or") return this.bool((s) => (a(s) || b(s) ? 1 : 0));
			return this.bool((s) => (!a(s) !== !b(s) ? 1 : 0));
		}
		if (op === "not" && nodes.length === 1) {
			const a = this.build(nodes[0], true);
			return this.bool((s) => (a(s) ? 0 : 1));
		}
		const args = nodes.map((x) => this.build(x, sensitive));
		if (args.length === 1) {
			const [a] = args;
			if (op === "unaryMinus") return this.fold(args, (s) => -a(s));
			if (op === "unaryPlus") return a;
			if (op === "factorial") return this.fold(args, (s) => factorial(a(s)));
			throw new Unsupported();
		}
		if (args.length === 2) {
			const [a, b] = args;
			// A constant operand is read once instead of being called per evaluation, and a
			// cell (parameter, index of a sum) is read without a call.
			const ca = this.consts.get(a);
			const cb = this.consts.get(b);
			const ra = this.reads.get(a);
			const rb = this.reads.get(b);
			switch (op) {
				case "add":
					if (cb !== undefined) return ra ? () => ra.v + cb : this.fold(args, (s) => a(s) + cb);
					if (ra && rb) return () => ra.v + rb.v;
					if (rb) return (s) => a(s) + rb.v;
					if (ra) return (s) => ra.v + b(s);
					return this.fold(args, (s) => a(s) + b(s));
				case "subtract":
					if (cb !== undefined) return ra ? () => ra.v - cb : this.fold(args, (s) => a(s) - cb);
					if (ca !== undefined) return rb ? () => ca - rb.v : this.fold(args, (s) => ca - b(s));
					if (ra && rb) return () => ra.v - rb.v;
					if (rb) return (s) => a(s) - rb.v;
					return this.fold(args, (s) => a(s) - b(s));
				case "multiply":
					if (ca !== undefined) return rb ? () => ca * rb.v : this.fold(args, (s) => ca * b(s));
					if (cb !== undefined) return ra ? () => ra.v * cb : this.fold(args, (s) => a(s) * cb);
					if (ra && rb) return () => ra.v * rb.v;
					if (rb) return (s) => a(s) * rb.v;
					if (ra) return (s) => ra.v * b(s);
					return this.fold(args, (s) => a(s) * b(s));
				case "divide":
					if (cb !== undefined) return this.fold(args, (s) => a(s) / cb);
					return this.fold(args, (s) => a(s) / b(s));
				case "pow":
					if (sensitive && !(cb !== undefined && Number.isInteger(cb))) return this.fold(args, sensitivePow(a, b));
					if (cb === 2 && ra) return () => ra.v * ra.v;
					if (cb === 2) return this.fold(args, (s) => {
						const v = a(s);
						return v * v;
					});
					if (cb !== undefined) return this.fold(args, (s) => Math.pow(a(s), cb));
					return this.fold(args, (s) => Math.pow(a(s), b(s)));
				case "mod": {
					const f = BINARY.mod;
					return this.fold(args, (s) => f(a(s), b(s)));
				}
			}
		}
		throw new Unsupported();
	}

	private call(n: Node, sensitive: boolean): NativeFn {
		const fnNode = n.fn as MathNode & { name?: string };
		if (fnNode.type !== "SymbolNode") throw new Unsupported();
		const name = fnNode.name as string;
		const nodes = n.args ?? [];
		const block = this.block;
		if (this.tail?.nodes.has(n)) {
			// The last step of a recursive definition: the arguments of the next step.
			const args = nodes.map((x) => this.build(x, true));
			const state = this.tail.state;
			const count = args.length;
			return (s) => {
				const values = new Array<number>(count);
				for (let i = 0; i < count; i++) values[i] = args[i](s);
				state.args = values;
				return 0;
			};
		}
		if (isSeries(n) && block[name] === undefined) return this.series(name === "__prod", nodes, sensitive);

		// The block's own functions (f(x) = ..., piecewise helpers, f'), and names not known
		// here that may be defined further down the block: looked up when called.
		if (block[name] !== undefined || (!has(this.functions, name) && !isBuiltin(name, nodes.length))) {
			const args = nodes.map((x) => this.build(x, true));
			return (s) => {
				const f = s[name] === undefined ? block[name] : undefined;
				if (typeof f !== "function") return fallback();
				return numberResult(callWith(f as (...a: number[]) => unknown, args, s));
			};
		}
		if (has(this.functions, name)) {
			const f = this.functions[name] as (...a: number[]) => unknown;
			const args = nodes.map((x) => this.build(x, true));
			return (s) => numberResult(callWith(f, args, s));
		}

		const args = nodes.map((x) => this.build(x, sensitive || REALIZING.has(name)));
		if (args.length === 1 && has(UNARY, name)) {
			const f = UNARY[name];
			const [a] = args;
			const domain = sensitive && has(COMPLEX_DOMAIN, name) ? COMPLEX_DOMAIN[name] : null;
			if (domain) {
				const checked: NativeFn = (s) => {
					const x = a(s);
					if (domain(x)) throw POINT_FALLBACK;
					return f(x);
				};
				// A constant in the complex domain stays a run-time check (it sends points to mathjs).
				const c = this.consts.get(a);
				return c !== undefined && domain(c) ? checked : this.fold(args, checked);
			}
			return this.fold(args, (s) => f(a(s)));
		}
		if (args.length === 2 && has(BINARY, name)) {
			const [a, b] = args;
			if (name === "pow" && sensitive) return sensitivePow(a, b);
			const f = BINARY[name];
			if (name === "log" && sensitive) {
				return (s) => {
					const x = a(s);
					const base = b(s);
					if (x < 0 || base < 0) throw POINT_FALLBACK;
					return f(x, base);
				};
			}
			return this.fold(args, (s) => f(a(s), b(s)));
		}
		if (args.length >= 1 && has(VARIADIC, name)) {
			const f = VARIADIC[name];
			if (args.length === 2) {
				const [a, b] = args;
				return this.fold(args, (s) => f(a(s), b(s)));
			}
			return this.fold(args, (s) => f(...args.map((a) => a(s))));
		}
		throw new Unsupported();
	}
}

/** Work in a subtree, roughly: operations, with function calls counting more. */
function cost(node: MathNode): number {
	const n = node as Node;
	let c = n.type === "FunctionNode" ? 4 : COMPOUND.has(n.type) ? 1 : 0;
	for (const child of children(n)) c += cost(child);
	return c;
}

function containsAny(node: MathNode, set: ReadonlySet<unknown>): boolean {
	if (set.has(node)) return true;
	return children(node).some((child) => containsAny(child, set));
}

function isBuiltin(name: string, arity: number): boolean {
	return (
		(arity === 1 && has(UNARY, name)) ||
		(arity === 2 && has(BINARY, name)) ||
		(arity >= 1 && has(VARIADIC, name))
	);
}

/** mathjs gives a complex power for a negative base and a non-integer exponent. */
function sensitivePow(a: NativeFn, b: NativeFn): NativeFn {
	return (s) => {
		const x = a(s);
		const y = b(s);
		if (x < 0 && !Number.isInteger(y)) throw POINT_FALLBACK;
		return Math.pow(x, y);
	};
}

function callWith(f: (...a: number[]) => unknown, args: NativeFn[], s: Record<string, unknown>): unknown {
	switch (args.length) {
		case 0:
			return f();
		case 1:
			return f(args[0](s));
		case 2:
			return f(args[0](s), args[1](s));
		case 3:
			return f(args[0](s), args[1](s), args[2](s));
		default:
			return f(...args.map((a) => a(s)));
	}
}

/** A function's result as a number; anything else (complex, boolean, …) is left to mathjs. */
function numberResult(v: unknown): number {
	if (typeof v === "number") return v;
	throw POINT_FALLBACK;
}
