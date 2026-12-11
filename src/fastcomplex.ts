// Native evaluation of complex formulas f(z) for domain coloring and conformal grids.
//
// A domain coloring evaluates f at every pixel (~10^5 times). mathjs spends most of
// that in typed-function dispatch and scope lookups. Here the expression tree becomes
// JS closures that call the same complex.js methods mathjs calls (x.add(y), x.sin(), …)
// and follow mathjs' rules for plain numbers (sqrt(-4) = 2i, log(-1) = iπ), so the
// values are the ones mathjs would give. Unsupported formulas return null and stay
// with mathjs; COMPLEX_FALLBACK at run time does the same for the rest of the plot, and
// COMPLEX_POINT_FALLBACK for a single evaluation.
// (Self-contained, like the other leaf modules, so the tests can load it directly.)

import { complex, factorial as mFactorial, mod as mMod, type MathNode } from "mathjs";

/** The complex.js methods used here (mathjs' Complex type does not list them). */
interface C {
	re: number;
	im: number;
	add(b: C): C;
	sub(b: C): C;
	mul(b: C): C;
	div(b: C): C;
	pow(b: C): C;
	neg(): C;
	sqrt(): C;
	exp(): C;
	log(): C;
	sin(): C;
	cos(): C;
	tan(): C;
	sinh(): C;
	cosh(): C;
	tanh(): C;
	abs(): number;
	arg(): number;
	conjugate(): C;
}
type Value = number | C;

/** The formula needs mathjs from now on (a variable is neither a number nor complex). */
export const COMPLEX_FALLBACK: Error = new Error("evaluate with mathjs");
/** This one evaluation needs mathjs. */
export const COMPLEX_POINT_FALLBACK: Error = new Error("evaluate this point with mathjs");
export type NativeComplexFn = (scope: Record<string, unknown>) => Value;

/** complex.js' class, the same one mathjs uses. */
const ComplexClass = (complex(0, 0) as unknown as { constructor: new (re: number, im: number) => C }).constructor;
const isC = (v: unknown): v is C => v instanceof ComplexClass;
const toC = (v: Value): C => (typeof v === "number" ? new ComplexClass(v, 0) : v);
const I = new ComplexClass(0, 1);

/** A complex number of the kind mathjs uses, without going through mathjs' complex(). */
export function complexValue(re: number, im: number): C {
	return new ComplexClass(re, im);
}

/** True for a complex number of the kind mathjs uses. */
export function isComplexValue(v: unknown): boolean {
	return isC(v);
}

const CONSTANTS: Record<string, Value> = {
	pi: Math.PI,
	PI: Math.PI,
	e: Math.E,
	E: Math.E,
	tau: 2 * Math.PI,
	phi: (1 + Math.sqrt(5)) / 2,
	i: I,
	Infinity: Infinity,
	NaN: NaN,
};

const FACTORIALS: number[] = [];
/** n! for a real n as mathjs gives it; mathjs has no factorial of complex numbers. */
function factorial(x: Value): Value {
	if (typeof x !== "number") throw COMPLEX_POINT_FALLBACK;
	if (Number.isInteger(x) && x >= 0 && x <= 170) return (FACTORIALS[x] ??= mFactorial<number>(x));
	return mFactorial<number>(x);
}

/** Functions as mathjs defines them for numbers and for complex numbers. */
const UNARY: Record<string, (x: Value) => Value> = {
	sqrt: (x) => (typeof x === "number" ? (x >= 0 || Number.isNaN(x) ? Math.sqrt(x) : new ComplexClass(x, 0).sqrt()) : x.sqrt()),
	exp: (x) => (typeof x === "number" ? Math.exp(x) : x.exp()),
	log: (x) => (typeof x === "number" ? (x >= 0 || Number.isNaN(x) ? Math.log(x) : new ComplexClass(x, 0).log()) : x.log()),
	sin: (x) => (typeof x === "number" ? Math.sin(x) : x.sin()),
	cos: (x) => (typeof x === "number" ? Math.cos(x) : x.cos()),
	tan: (x) => (typeof x === "number" ? Math.tan(x) : x.tan()),
	sinh: (x) => (typeof x === "number" ? Math.sinh(x) : x.sinh()),
	cosh: (x) => (typeof x === "number" ? Math.cosh(x) : x.cosh()),
	tanh: (x) => (typeof x === "number" ? Math.tanh(x) : x.tanh()),
	abs: (x) => (typeof x === "number" ? Math.abs(x) : x.abs()),
	arg: (x) => (typeof x === "number" ? Math.atan2(0, x) : x.arg()),
	re: (x) => (typeof x === "number" ? x : x.re),
	im: (x) => (typeof x === "number" ? 0 : x.im),
	conj: (x) => (typeof x === "number" ? x : x.conjugate()),
	square: (x) => (typeof x === "number" ? x * x : x.mul(x)),
	factorial,
};

// complex.js' add, sub, mul and div step for step (the same values and special cases), without
// its argument parser: new Complex(re, im) parses its arguments, which costs as much as the
// arithmetic. A result is made with Object.create instead; it is the same kind of object.
const COMPLEX_PROTO = ComplexClass.prototype as object;
const SPECIAL = ComplexClass as unknown as { NAN: C; INFINITY: C; ZERO: C };
function make(re: number, im: number): C {
	const c = Object.create(COMPLEX_PROTO) as C;
	c.re = re;
	c.im = im;
	return c;
}
const reOf = (v: Value): number => (typeof v === "number" ? v : v.re);
const imOf = (v: Value): number => (typeof v === "number" ? 0 : v.im);
/** complex.js' isInfinite: a part that is ±∞ or NaN. */
const infinite = (re: number, im: number): boolean => !(Number.isFinite(re) && Number.isFinite(im));

function add(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") return a + b;
	const ar = reOf(a);
	const ai = imOf(a);
	const br = reOf(b);
	const bi = imOf(b);
	const aInf = infinite(ar, ai);
	const bInf = infinite(br, bi);
	if (aInf || bInf) return aInf && bInf ? SPECIAL.NAN : SPECIAL.INFINITY;
	return make(ar + br, ai + bi);
}
function sub(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") return a - b;
	const ar = reOf(a);
	const ai = imOf(a);
	const br = reOf(b);
	const bi = imOf(b);
	const aInf = infinite(ar, ai);
	const bInf = infinite(br, bi);
	if (aInf || bInf) return aInf && bInf ? SPECIAL.NAN : SPECIAL.INFINITY;
	return make(ar - br, ai - bi);
}
function mul(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") return a * b;
	const ar = reOf(a);
	const ai = imOf(a);
	const br = reOf(b);
	const bi = imOf(b);
	const aInf = infinite(ar, ai);
	const bInf = infinite(br, bi);
	const aZero = ar === 0 && ai === 0;
	const bZero = br === 0 && bi === 0;
	if ((aInf && bZero) || (bInf && aZero)) return SPECIAL.NAN;
	if (aInf || bInf) return SPECIAL.INFINITY;
	if (bi === 0 && ai === 0) return make(ar * br, 0);
	return make(ar * br - ai * bi, ar * bi + ai * br);
}
function div(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") return a / b;
	const ar = reOf(a);
	const ai = imOf(a);
	const br = reOf(b);
	const bi = imOf(b);
	const aInf = infinite(ar, ai);
	const bInf = infinite(br, bi);
	const aZero = ar === 0 && ai === 0;
	const bZero = br === 0 && bi === 0;
	if ((aZero && bZero) || (aInf && bInf)) return SPECIAL.NAN;
	if (bZero || aInf) return SPECIAL.INFINITY;
	if (aZero || bInf) return SPECIAL.ZERO;
	if (bi === 0) return make(ar / br, ai / br);
	if (Math.abs(br) < Math.abs(bi)) {
		const x = br / bi;
		const t = br * x + bi;
		return make((ar * x + ai) / t, (ai * x - ar) / t);
	}
	const x = bi / br;
	const t = bi * x + br;
	return make((ar + ai * x) / t, (ai - ar * x) / t);
}
/** mathjs' pow: complex for a negative base with a non-integer exponent. */
function pow(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") {
		if (Number.isInteger(b) || a >= 0) {
			if ((a * a < 1 && b === Infinity) || (a * a > 1 && b === -Infinity)) return 0;
			return Math.pow(a, b);
		}
		if ((a * a < 1 && b === Infinity) || (a * a > 1 && b === -Infinity)) return 0;
		return new ComplexClass(a, 0).pow(new ComplexClass(b, 0));
	}
	return toC(a).pow(toC(b));
}

/** mathjs' mod: numbers only (it has none for complex numbers). */
function mod(a: Value, b: Value): Value {
	if (typeof a === "number" && typeof b === "number") return mMod(a, b);
	throw COMPLEX_POINT_FALLBACK;
}

const BINARY: Record<string, (a: Value, b: Value) => Value> = { add, subtract: sub, multiply: mul, divide: div, pow, mod };

// mathjs compares numbers with a tolerance (config relTol 1e-12, absTol 1e-15), and complex
// numbers part by part; it has no order for complex numbers (an error, left to mathjs).
function nearlyEqual(a: number, b: number): boolean {
	if (Number.isNaN(a) || Number.isNaN(b)) return false;
	if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
	if (a === b) return true;
	return Math.abs(a - b) <= Math.max(1e-12 * Math.max(Math.abs(a), Math.abs(b)), 1e-15);
}
function equal(a: Value, b: Value): boolean {
	if (typeof a === "number" && typeof b === "number") return nearlyEqual(a, b);
	const x = toC(a);
	const y = toC(b);
	return nearlyEqual(x.re, y.re) && nearlyEqual(x.im, y.im);
}
function real(v: Value): number {
	if (typeof v === "number") return v;
	throw COMPLEX_POINT_FALLBACK;
}
const COMPARE: Record<string, (a: Value, b: Value) => boolean> = {
	equal,
	unequal: (a, b) => !equal(a, b),
	smaller: (a, b) => {
		const x = real(a);
		const y = real(b);
		return x < y && !nearlyEqual(x, y);
	},
	smallerEq: (a, b) => {
		const x = real(a);
		const y = real(b);
		return x <= y || nearlyEqual(x, y);
	},
	larger: (a, b) => {
		const x = real(a);
		const y = real(b);
		return x > y && !nearlyEqual(x, y);
	},
	largerEq: (a, b) => {
		const x = real(a);
		const y = real(b);
		return x >= y || nearlyEqual(x, y);
	},
};
/** mathjs' `cond ? a : b`: a complex condition is true unless both parts are 0 (or NaN). */
function condition(v: Value): boolean {
	return typeof v === "number" ? !!v : !!(v.re || v.im);
}
/** An operand of and, or, xor, not: mathjs refuses most complex ones, so those go to mathjs. */
function logical(v: Value): boolean {
	return !!real(v);
}

/** A sum or product with more terms than this is refused (as in series.ts). */
const MAX_SERIES_TERMS = 100000;

/**
 * Number of index values a, a + 1, … up to b (b included up to rounding); 0 if b < a,
 * -1 if a bound is NaN. The same function as in series.ts, fastfn.ts and calculus.ts.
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

/** A bound of a sum: a real number (a complex one with no imaginary part counts). */
function realBound(v: Value): number {
	if (typeof v === "number") return v;
	if (v.im === 0) return v.re;
	throw COMPLEX_POINT_FALLBACK;
}

type Node = MathNode & {
	value?: unknown;
	name?: string;
	fn?: string | MathNode;
	args?: MathNode[];
	content?: MathNode;
	condition?: MathNode;
	trueExpr?: MathNode;
	falseExpr?: MathNode;
	conditionals?: string[];
	params?: MathNode[];
};

class Unsupported extends Error {}

const has = (table: object, key: string): boolean => Object.getOwnPropertyDescriptor(table, key) !== undefined;

/**
 * Translates a formula in z into closures, or returns null. Symbols are looked up in the
 * call scope, then the block, then the constants (i, pi, e, …). Functions: the block's own
 * and `functions` (zeta, erf, …) are called with numbers or complex numbers; built-ins are
 * the ones in UNARY.
 */
export function nativeComplex(
	node: MathNode,
	block: Record<string, unknown>,
	functions: Record<string, (...args: never[]) => unknown> = {},
	tail?: { nodes: ReadonlySet<unknown>; state: { args: unknown[] | null } }
): NativeComplexFn | null {
	// Indices of the sums and products around the node being built, innermost last.
	const binders: Array<{ name: string; v: number }> = [];
	// Closures whose value is true/false (as 1/0), like mathjs comparisons.
	const bools = new WeakSet<NativeComplexFn>();
	const bool = (fn: NativeComplexFn) => {
		bools.add(fn);
		return fn;
	};
	// mathjs refuses true/false next to complex numbers (true * 2i, true == 1i): a comparison
	// may only be a condition, or an operand of and, or, xor and not.
	const value = (node: MathNode): NativeComplexFn => {
		const fn = build(node);
		if (bools.has(fn)) throw new Unsupported();
		return fn;
	};
	const build = (node: MathNode): NativeComplexFn => {
		const n = node as Node;
		switch (n.type) {
			case "ConditionalNode": {
				const test = build(n.condition as MathNode);
				const a = build(n.trueExpr as MathNode);
				const b = build(n.falseExpr as MathNode);
				if (bools.has(a) !== bools.has(b)) throw new Unsupported();
				const fn: NativeComplexFn = (s) => (condition(test(s)) ? a(s) : b(s));
				return bools.has(a) ? bool(fn) : fn;
			}
			case "RelationalNode": {
				const params = (n.params ?? []).map(value);
				const tests = (n.conditionals ?? []).map((c) => {
					if (!has(COMPARE, c)) throw new Unsupported();
					return COMPARE[c];
				});
				return bool((s) => {
					let rhs = params[0](s);
					for (let i = 0; i < tests.length; i++) {
						const lhs = rhs;
						rhs = params[i + 1](s);
						if (!tests[i](lhs, rhs)) return 0;
					}
					return 1;
				});
			}
			case "ConstantNode": {
				const v = n.value;
				if (typeof v !== "number") throw new Unsupported();
				return () => v;
			}
			case "ParenthesisNode":
				return build(n.content as MathNode);
			case "SymbolNode": {
				const name = n.name as string;
				for (let i = binders.length - 1; i >= 0; i--) {
					const binder = binders[i];
					if (binder.name === name) return () => binder.v;
				}
				const constant = has(CONSTANTS, name) ? CONSTANTS[name] : undefined;
				return (s) => {
					let v = s[name];
					if (v === undefined) v = block[name];
					if (typeof v === "number" || isC(v)) return v;
					if (v !== undefined || constant === undefined) throw COMPLEX_FALLBACK;
					return constant;
				};
			}
			case "OperatorNode": {
				const op = n.fn as string;
				const logic = op === "and" || op === "or" || op === "xor" || op === "not";
				const args = (n.args ?? []).map(logic ? build : value);
				if (args.length === 2 && has(COMPARE, op)) {
					const test = COMPARE[op];
					const [a, b] = args;
					return bool((s) => (test(a(s), b(s)) ? 1 : 0));
				}
				// mathjs evaluates the right side of and/or only when the left one doesn't decide.
				if (args.length === 2 && op === "and") {
					const [a, b] = args;
					return bool((s) => (logical(a(s)) && logical(b(s)) ? 1 : 0));
				}
				if (args.length === 2 && op === "or") {
					const [a, b] = args;
					return bool((s) => (logical(a(s)) || logical(b(s)) ? 1 : 0));
				}
				if (args.length === 2 && op === "xor") {
					const [a, b] = args;
					return bool((s) => (logical(a(s)) !== logical(b(s)) ? 1 : 0));
				}
				if (args.length === 1 && op === "not") {
					const [a] = args;
					return bool((s) => (logical(a(s)) ? 0 : 1));
				}
				if (args.length === 1 && op === "unaryMinus") {
					const [a] = args;
					return (s) => {
						const v = a(s);
						return typeof v === "number" ? -v : v.neg();
					};
				}
				if (args.length === 1 && op === "unaryPlus") return args[0];
				if (args.length === 1 && op === "factorial") {
					const [a] = args;
					return (s) => factorial(a(s));
				}
				if (args.length === 2 && has(BINARY, op)) {
					const f = BINARY[op];
					const [a, b] = args;
					return (s) => f(a(s), b(s));
				}
				throw new Unsupported();
			}
			case "FunctionNode": {
				const fnNode = n.fn as MathNode & { name?: string };
				if (fnNode.type !== "SymbolNode") throw new Unsupported();
				const name = fnNode.name as string;
				const nodes = n.args ?? [];
				if (tail?.nodes.has(node)) {
					// The last step of a recursive definition: the arguments of the next step.
					const args = nodes.map(value);
					const state = tail.state;
					return (s) => {
						state.args = args.map((a) => a(s));
						return 0;
					};
				}
				if ((name === "__sum" || name === "__prod") && nodes.length === 4 && nodes[1].type === "SymbolNode" && block[name] === undefined) {
					// __sum(term, k, a, b): a loop over k = a, a + 1, … ≤ b (see series.ts).
					const product = name === "__prod";
					const lo = value(nodes[2]);
					const hi = value(nodes[3]);
					const binder = { name: (nodes[1] as Node).name as string, v: 0 };
					binders.push(binder);
					let term: NativeComplexFn;
					try {
						term = value(nodes[0]);
					} finally {
						binders.pop();
					}
					return (s) => {
						const a = realBound(lo(s));
						const count = seriesCount(a, realBound(hi(s)));
						if (count < 0) return NaN;
						const saved = binder.v;
						let acc: Value = product ? 1 : 0;
						try {
							for (let i = 0; i < count; i++) {
								binder.v = a + i;
								acc = product ? mul(acc, term(s)) : add(acc, term(s));
							}
						} finally {
							binder.v = saved;
						}
						return acc;
					};
				}
				const args = nodes.map(value);
				const userOrPlugin = block[name] !== undefined || has(functions, name);
				if (!userOrPlugin && args.length === 1 && has(UNARY, name)) {
					const f = UNARY[name];
					const [a] = args;
					return (s) => f(a(s));
				}
				if (!userOrPlugin && args.length === 2 && name === "pow") {
					const [a, b] = args;
					return (s) => pow(a(s), b(s));
				}
				if (!userOrPlugin && args.length === 2 && name === "log") {
					// mathjs: log(x, base) = log(x) / log(base)
					const [a, b] = args;
					return (s) => div(UNARY.log(a(s)), UNARY.log(b(s)));
				}
				if (!userOrPlugin) throw new Unsupported();
				// The block's functions (g(z) = ...) and the plugin's (zeta, erf, …), called like mathjs would.
				const fixed = block[name] === undefined ? functions[name] : undefined;
				return (s) => {
					const f = (fixed ?? block[name]) as ((...a: Value[]) => unknown) | undefined;
					if (typeof f !== "function") throw COMPLEX_FALLBACK;
					const v = f(...args.map((a) => a(s)));
					if (typeof v === "number" || isC(v)) return v;
					throw COMPLEX_POINT_FALLBACK;
				};
			}
			default:
				throw new Unsupported();
		}
	};
	try {
		const fn = build(node);
		// A comparison as the whole formula: mathjs answers true/false, which is not a value to plot.
		return bools.has(fn) ? null : fn;
	} catch {
		return null;
	}
}
