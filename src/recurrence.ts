// Recursive definitions: sequences and other functions of whole numbers.
//
//   a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1      Fibonacci
//   u(n + 1) = r u(n) (1 - u(n)), u(0) = 0.2            the logistic map
//   C(n, k) = k == 0 or k == n ? 1 : C(n - 1, k - 1) + C(n - 1, k)
//
// A definition is not drawn; seq((n, a(n)), n: 0..20) or a(floor(x)) shows it. Each value is
// computed once per render (a cache by argument), and a(n) for a large n first computes the
// values below it in order, so the recursion stays shallow instead of n calls deep.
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
/** a(n) computes the values below n first, at most this many of them. */
export const MAX_WARMUP = 100000;

export interface SequenceOptions {
	name: string;
	arity: number;
	/** Computes the value for the arguments (no cache). */
	evaluate: (args: unknown[]) => unknown;
	/** Initial values by key (see argumentKey). */
	initials: Map<string, unknown>;
	/** Depth of the calls running now, shared by the definitions of a block. */
	depth: { now: number };
	/** The formula calls a defined function (itself or another one): worth computing in order. */
	recursive: boolean;
}

/** Cache key of an argument list: numbers only (other values are not cached). */
export function argumentKey(args: unknown[]): string | null {
	for (const a of args) if (typeof a !== "number") return null;
	return args.map((a) => String(a as number)).join(",");
}

/** The function behind a definition: initial values, a cache, and a depth limit. */
export function makeSequence(o: SequenceOptions): (...args: unknown[]) => unknown {
	const cache = new Map<string, unknown>();
	// Calls that failed with the whole depth available (a(-1) of Fibonacci never reaches a(0)):
	// they fail the same way again, so a curve a(floor(x)) does not retry them at every point.
	const failed = new Map<string, unknown>();
	const tooDeep = () =>
		new Error(
			`${o.name}: the recursion goes deeper than ${MAX_RECURSION_DEPTH} steps; give it a starting value like ${o.name}(0) = 1, or a condition that ends it`
		);
	// One parameter: the lowest initial value, from where values are computed in order.
	let low = 0;
	if (o.arity === 1) {
		const starts = [...o.initials.keys()].map(Number).filter(Number.isInteger);
		if (starts.length > 0) low = Math.min(...starts);
	}
	// All values from low + 1 up to `ready` are in the cache (or failed and need no retry here).
	let ready = low;

	const call = (...args: unknown[]): unknown => {
		if (args.length !== o.arity) {
			throw new Error(`${o.name} takes ${o.arity} argument${o.arity === 1 ? "" : "s"}, got ${args.length}`);
		}
		const key = argumentKey(args);
		if (key !== null) {
			if (o.initials.has(key)) return o.initials.get(key);
			if (cache.has(key)) return cache.get(key);
			if (failed.has(key)) throw failed.get(key);
		}
		if (o.depth.now >= MAX_RECURSION_DEPTH) throw tooDeep();
		const n = args[0];
		if (o.recursive && o.arity === 1 && o.depth.now === 0 && typeof n === "number" && Number.isInteger(n)) {
			// a(500) from a(499) and a(498), …: compute a(low + 1), a(low + 2), … first, so each
			// step finds the values it needs in the cache.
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
			value = o.evaluate(args);
		} catch (err) {
			// The JavaScript stack can end before the depth limit (deep chains in mathjs).
			const error = err instanceof RangeError && /call stack/i.test(err.message) ? tooDeep() : err;
			if (outermost && key !== null) failed.set(key, error);
			throw error;
		} finally {
			o.depth.now--;
		}
		if (key !== null) cache.set(key, value);
		return value;
	};
	return call;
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
