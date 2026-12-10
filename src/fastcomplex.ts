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

import { complex, type MathNode } from "mathjs";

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
};

function add(a: Value, b: Value): Value {
	return typeof a === "number" && typeof b === "number" ? a + b : toC(a).add(toC(b));
}
function sub(a: Value, b: Value): Value {
	return typeof a === "number" && typeof b === "number" ? a - b : toC(a).sub(toC(b));
}
function mul(a: Value, b: Value): Value {
	return typeof a === "number" && typeof b === "number" ? a * b : toC(a).mul(toC(b));
}
function div(a: Value, b: Value): Value {
	return typeof a === "number" && typeof b === "number" ? a / b : toC(a).div(toC(b));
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

const BINARY: Record<string, (a: Value, b: Value) => Value> = { add, subtract: sub, multiply: mul, divide: div, pow };

type Node = MathNode & {
	value?: unknown;
	name?: string;
	fn?: string | MathNode;
	args?: MathNode[];
	content?: MathNode;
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
	functions: Record<string, (...args: never[]) => unknown> = {}
): NativeComplexFn | null {
	const build = (node: MathNode): NativeComplexFn => {
		const n = node as Node;
		switch (n.type) {
			case "ConstantNode": {
				const v = n.value;
				if (typeof v !== "number") throw new Unsupported();
				return () => v;
			}
			case "ParenthesisNode":
				return build(n.content as MathNode);
			case "SymbolNode": {
				const name = n.name as string;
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
				const args = (n.args ?? []).map(build);
				if (args.length === 1 && op === "unaryMinus") {
					const [a] = args;
					return (s) => {
						const v = a(s);
						return typeof v === "number" ? -v : v.neg();
					};
				}
				if (args.length === 1 && op === "unaryPlus") return args[0];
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
				const args = (n.args ?? []).map(build);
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
		return build(node);
	} catch {
		return null;
	}
}
