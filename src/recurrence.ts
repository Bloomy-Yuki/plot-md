// Recursive definitions: sequences and other functions of whole numbers.
//
//   a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1      Fibonacci
//   u(n + 1) = r u(n) (1 - u(n)), u(0) = 0.2            the logistic map
//   C(n, k) = k == 0 or k == n ? 1 : C(n - 1, k - 1) + C(n - 1, k)
//
// A definition is not drawn; seq((n, a(n)), n: 0..20) or a(floor(x)) shows it. Each value is
// computed once per render (a cache by argument), and a(n) for a large n first computes the
// values below it in order, so the recursion stays shallow instead of n calls deep. A formula
// that calls itself only as its last step (esc(n, c, z) = … ? n : esc(n - 1, c, z^2 + c)) runs
// as a loop instead: no stack, no cache entry per step, and up to 100000 steps.
// (Self-contained, like the other leaf modules, so the tests can load it directly.)

/** A parameter of a definition; `shift` is c in u(n + c) = …. */
export interface DefinitionParam {
	name: string;
	shift: number;
}

export interface Definition {
	name: string;
	params: DefinitionParam[];
	/** The formula after "=" (without the initial values). */
	body: string;
	/** Initial values written on the same line: `, a(0) = 0, a(1) = 1`. */
	initials: InitialValue[];
}

export interface InitialValue {
	name: string;
	/** The arguments as written, e.g. ["0"] for a(0) = 1. */
	args: string[];
	value: string;
}

/** Names with a meaning of their own on the left of "=" (y = …, r(θ) = …, w = …) or as variables. */
const RESERVED_NAMES = new Set(["x", "y", "z", "t", "r", "w", "e", "i", "pi"]);
/** f(x) = … and g(z) = … are curves and complex functions, not definitions of this kind. */
const CURVE_PARAMS = new Set(["x", "z"]);

const PARAM = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s*([+-])\s*(\d+))?$/;

/**
 * `name(n) = formula` (also `name(n + 1) = …`, several parameters, and initial values after
 * the formula), or null if the line is something else. Throws for a definition with a
 * mistake in it.
 */
export function parseDefinition(line: string): Definition | null {
	const eq = splitAtEquals(line.trim());
	if (!eq) return null;
	const lhs = eq.lhs.match(/^([A-Za-z][A-Za-z0-9_]*)\s*\(([^()]*)\)$/);
	if (!lhs) return null;
	const name = lhs[1];
	const argTexts = lhs[2].split(",").map((a) => a.trim());
	const params: DefinitionParam[] = [];
	for (const arg of argTexts) {
		const m = arg.match(PARAM);
		// a(0) = 1, a(2k) = …: not a definition (an initial value, or something else)
		if (!m) return null;
		params.push({ name: m[1], shift: m[3] ? (m[2] === "-" ? -1 : 1) * Number(m[3]) : 0 });
	}
	if (RESERVED_NAMES.has(name)) return null;
	if (params.length === 1 && CURVE_PARAMS.has(params[0].name) && params[0].shift === 0) return null;
	const names = params.map((p) => p.name);
	if (new Set(names).size !== names.length) throw new Error(`the parameters of ${name} must have different names`);
	for (const p of names) {
		if (p === "y") throw new Error(`y is a plot variable; use another name for the parameter of ${name}, like n`);
	}
	const parts = splitTopLevel(eq.rhs);
	const body = parts[0];
	if (!body) throw new Error(`${name}(…) = needs a formula`);
	const initials: InitialValue[] = [];
	for (const part of parts.slice(1)) {
		const init = parseInitialValue(part, new Set([name]));
		if (!init) throw new Error(`after the formula, write initial values like ${name}(0) = 1`);
		initials.push(init);
	}
	return { name, params, body, initials };
}

/**
 * `a(0) = 1` for a defined name: the arguments and the value, or null if the line is
 * something else. Arguments that are a single name make a definition instead.
 */
export function parseInitialValue(line: string, names: ReadonlySet<string>): InitialValue | null {
	const eq = splitAtEquals(line.trim());
	if (!eq) return null;
	const lhs = eq.lhs.match(/^([A-Za-z][A-Za-z0-9_]*)\s*\((.*)\)$/);
	if (!lhs || !names.has(lhs[1])) return null;
	const args = splitTopLevel(lhs[2]);
	if (args.some((a) => a === "") || args.every((a) => PARAM.test(a))) return null;
	if (splitTopLevel(eq.rhs).length !== 1 || eq.rhs === "") return null;
	return { name: lhs[1], args, value: eq.rhs };
}

/** The deepest a chain of calls may go before it counts as endless. */
export const MAX_RECURSION_DEPTH = 1000;
/** Steps of a definition that runs as a loop (it calls itself only as its last step, see tailCalls). */
export const MAX_LOOP_STEPS = 100000;
/**
 * Steps a definition may spend in calls that hit a limit, per drawing. After that it fails at
 * once: an endless recursion at every pixel of a heatmap would otherwise take minutes.
 */
export const MAX_WASTED_STEPS = 200000;
/** a(n) computes the values below n first, at most this many of them. */
export const MAX_WARMUP = 100000;
/** Values kept per definition and generation (a heatmap of a(x, y) has one per pixel); two generations at most. */
export const MAX_CACHE = 100000;

/** Where the formula's calls in tail position leave their arguments (see tailCalls). */
export interface TailState {
	/** The formula was compiled to hand back its last call instead of making it: run it as a loop. */
	loop: boolean;
	/** The arguments of the call the last evaluation ended in, or null. */
	args: unknown[] | null;
}

export interface SequenceOptions {
	name: string;
	arity: number;
	/**
	 * Computes the value for the arguments (no cache). With `tail.loop`, an evaluation may end
	 * by putting the arguments of a call of its own function into `tail.args` instead.
	 */
	evaluate: (args: unknown[]) => unknown;
	/** Initial values by key (see argumentKey). */
	initials: Map<string, unknown>;
	/** Depth of the calls running now, shared by the definitions of a block. */
	depth: { now: number };
	/** The formula calls a defined function (itself or another one): worth computing in order. */
	recursive: boolean;
	tail?: TailState;
}

/** Cache key of an argument list: numbers only (other values are not cached). */
export function argumentKey(args: unknown[]): string | null {
	let key = "";
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (typeof a !== "number") return null;
		key += i === 0 ? String(a) : "," + String(a);
	}
	return key;
}

/** A recursion that went past a limit (as opposed to an error in the formula). */
class RecursionLimit extends Error {}

/**
 * The JavaScript stack ran out ("Maximum call stack size exceeded"). Checked without a regular
 * expression: compiling one needs stack too, and near the end of it fails with an error of its own.
 */
function stackOverflow(err: unknown): boolean {
	try {
		return err instanceof Error && !(err instanceof RecursionLimit) && err.message.includes("call stack");
	} catch {
		return true;
	}
}

const MISSING = Symbol("missing");

/** The function behind a definition: initial values, a cache, and limits on depth and steps. */
export function makeSequence(o: SequenceOptions): (...args: unknown[]) => unknown {
	const limitError = (steps: number) =>
		new RecursionLimit(
			`${o.name}: the recursion goes deeper than ${steps} steps; give it a starting value like ${o.name}(0) = 1, or a condition that ends it`
		);
	// One parameter: the number itself is the key (no text per call); several: argumentKey.
	type Key = number | string;
	const keyOf = (args: unknown[]): Key | null => {
		if (o.arity !== 1) return argumentKey(args);
		const a = args[0];
		return typeof a === "number" ? a : null;
	};

	// Two generations: when the newer one is full, the older one is dropped.
	let cache = new Map<Key, unknown>();
	let older = new Map<Key, unknown>();
	const find = (key: Key): unknown => {
		const v = cache.get(key);
		if (v !== undefined || cache.has(key)) return v;
		const w = older.get(key);
		if (w !== undefined || older.has(key)) return w;
		return MISSING;
	};
	const store = (key: Key, value: unknown) => {
		if (cache.size >= MAX_CACHE) {
			older = cache;
			cache = new Map();
			ready = low; // the values below `ready` may be gone
		}
		cache.set(key, value);
	};
	// Calls that failed with the whole depth available (a(-1) of Fibonacci never reaches a(0)):
	// they fail the same way again, so a curve a(floor(x)) does not retry them at every point.
	const failed = new Map<Key, unknown>();
	let wasted = 0;
	let hopeless: RecursionLimit | null = null;

	// Initial values under the cache's keys; read again when more are added (they are set
	// after the function exists, and may call it).
	let starts = new Map<Key, unknown>();
	let startCount = -1;
	// One parameter: the lowest initial value, from where values are computed in order.
	let low = 0;
	// All values from low + 1 up to `ready` are in the cache (or failed and need no retry here).
	let ready = 0;
	const syncStarts = () => {
		if (o.initials.size === startCount) return;
		startCount = o.initials.size;
		starts = new Map();
		for (const [k, v] of o.initials) starts.set(o.arity === 1 ? Number(k) : k, v);
		low = 0;
		if (o.arity === 1) {
			const ints = [...starts.keys()].filter((k) => Number.isInteger(k)) as number[];
			if (ints.length > 0) low = Math.min(...ints);
		}
		ready = low;
	};

	// A formula that ends in a call of its own function: each step hands back the next arguments.
	let loopLimit = MAX_LOOP_STEPS;
	const runLoop = (first: unknown[], tail: TailState): unknown => {
		let args = first;
		for (let steps = 0; ; steps++) {
			tail.args = null;
			const value = o.evaluate(args);
			const next = tail.args as unknown[] | null;
			if (next === null) return value;
			tail.args = null;
			if (steps >= loopLimit) throw limitError(loopLimit);
			// A starting value, or (one parameter) a value computed before, ends the chain.
			if (starts.size > 0 || o.arity === 1) {
				const key = keyOf(next);
				if (key !== null) {
					if (starts.has(key)) return starts.get(key);
					if (o.arity === 1) {
						const v = find(key);
						if (v !== MISSING) return v;
					}
				}
			}
			args = next;
		}
	};

	const call = (...args: unknown[]): unknown => {
		if (args.length !== o.arity) {
			throw new Error(`${o.name} takes ${o.arity} argument${o.arity === 1 ? "" : "s"}, got ${args.length}`);
		}
		syncStarts();
		const loop = o.tail?.loop === true ? o.tail : null;
		// A loop with several parameters (esc(n, a, b, u, v) at each pixel) rarely meets the same
		// arguments twice: no key, so no text per call and no cache entry per pixel.
		const key = loop !== null && o.arity !== 1 && starts.size === 0 ? null : keyOf(args);
		if (key !== null) {
			if (starts.has(key)) return starts.get(key);
			const v = find(key);
			if (v !== MISSING) return v;
			if (failed.has(key)) throw failed.get(key);
		}
		if (hopeless !== null) throw hopeless;
		if (o.depth.now >= MAX_RECURSION_DEPTH) throw limitError(MAX_RECURSION_DEPTH);
		const n = args[0];
		if (loop === null && o.recursive && o.arity === 1 && o.depth.now === 0 && typeof n === "number" && Number.isInteger(n)) {
			// a(500) from a(499) and a(498), …: compute a(low + 1), a(low + 2), … first, so each
			// step finds the values it needs in the cache. (A loop needs no stack: no warm-up.)
			if (n > ready + 1 && n - ready <= MAX_WARMUP) {
				for (let m = ready + 1; m < n; m++) {
					try {
						call(m);
					} catch {
						break;
					}
					ready = m;
				}
			}
		}
		const outermost = o.depth.now === 0;
		o.depth.now++;
		let value: unknown;
		try {
			value = loop === null ? o.evaluate(args) : runLoop(args, loop);
		} catch (err) {
			// The JavaScript stack can end before the depth limit (deep chains in mathjs).
			const error = stackOverflow(err) ? limitError(MAX_RECURSION_DEPTH) : err;
			if (outermost && error instanceof RecursionLimit) {
				wasted += loop === null ? MAX_RECURSION_DEPTH : loopLimit;
				if (wasted >= MAX_WASTED_STEPS) hopeless = error;
				// After an endless loop, others get the depth limit: a heatmap full of them stays quick.
				loopLimit = MAX_RECURSION_DEPTH;
			}
			if (outermost && key !== null) failed.set(key, error);
			throw error;
		} finally {
			o.depth.now--;
		}
		if (key !== null) store(key, value);
		return value;
	};
	return call;
}

/** The parts of a mathjs expression tree that tailCalls reads. */
export interface FormulaNode {
	type: string;
	fn?: unknown;
	args?: FormulaNode[];
	content?: FormulaNode;
	condition?: FormulaNode;
	trueExpr?: FormulaNode;
	falseExpr?: FormulaNode;
	filter(test: (node: FormulaNode) => boolean): FormulaNode[];
}

/**
 * The calls of `name` that are the last step of the formula: the whole formula, or a branch of
 * `cond ? … : …`, as in esc(n, …) = n == 0 ? 0 : esc(n - 1, …). Such a definition can run as a
 * loop. Null if `name` is called anywhere else in the formula (or nowhere).
 */
export function tailCalls(node: FormulaNode, name: string, arity: number): Set<FormulaNode> | null {
	const isCall = (n: FormulaNode) => {
		const fn = n.fn as { type?: string; name?: string } | undefined;
		return n.type === "FunctionNode" && fn?.type === "SymbolNode" && fn.name === name;
	};
	const calls = (n: FormulaNode) => n.filter(isCall).length > 0;
	const found = new Set<FormulaNode>();
	const visit = (n: FormulaNode): boolean => {
		if (n.type === "ParenthesisNode" && n.content) return visit(n.content);
		if (n.type === "ConditionalNode" && n.condition && n.trueExpr && n.falseExpr) {
			return !calls(n.condition) && visit(n.trueExpr) && visit(n.falseExpr);
		}
		if (isCall(n)) {
			const args = n.args ?? [];
			if (args.length !== arity || args.some(calls)) return false;
			found.add(n);
			return true;
		}
		return !calls(n);
	};
	return visit(node) && found.size > 0 ? found : null;
}

// ---------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------

/** Splits at the first "=" that is not part of ==, <=, >= or !=. */
function splitAtEquals(s: string): { lhs: string; rhs: string } | null {
	for (let i = 0; i < s.length; i++) {
		if (s[i] !== "=") continue;
		const prev = s[i - 1] ?? "";
		const next = s[i + 1] ?? "";
		if (prev === "<" || prev === ">" || prev === "!" || prev === "=" || next === "=") {
			if (next === "=") i++;
			continue;
		}
		return { lhs: s.slice(0, i).trim(), rhs: s.slice(i + 1).trim() };
	}
	return null;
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
