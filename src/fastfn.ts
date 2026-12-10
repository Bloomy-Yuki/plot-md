// Native evaluation of plain real-valued formulas.
//
// mathjs evaluates every node through typed-function dispatch and a fresh scope map,
// which costs about a microsecond per call. Heatmaps, regions and contours evaluate a
// formula ~10^5 times per frame, so slider animations spend nearly all their time there.
// This module turns a mathjs expression tree built only from numbers, variables, the
// arithmetic operators and common elementary functions into a tree of JS closures.
// Anything else (user functions, comparisons, matrices, units, complex constants…) is
// not translated, and the caller keeps using mathjs.
//
// When a variable at run time is not a plain number (a complex z, a function, missing),
// the closure throws NATIVE_FALLBACK, and the caller evaluates with mathjs instead, so
// results and error behaviour match mathjs.

import { ceil as mCeil, fix as mFix, floor as mFloor, mod as mMod, round as mRound, type MathNode } from "mathjs";

/** Thrown when a native function cannot answer exactly like mathjs would. */
class NativeFallback extends Error {
	constructor() {
		super("evaluate with mathjs");
		this.name = "NativeFallback";
	}
}

/** The one NativeFallback instance (no new error object, or stack trace, per pixel). */
export const NATIVE_FALLBACK: Error = new NativeFallback();

export type NativeFn = (scope: Record<string, unknown>) => number;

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
};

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

/**
 * Translates `node` into a native function, or returns null if it uses anything
 * outside the supported subset. `shadowed(name)` says whether a function name is
 * redefined by the block (user functions, plugin overrides); those stay with mathjs.
 * Symbols are looked up at call time in the call scope, then `blockScope`, then the
 * mathjs constants.
 */
export function nativeReal(
	node: MathNode,
	blockScope: Record<string, unknown>,
	shadowed: (name: string) => boolean = () => false
): NativeFn | null {
	try {
		return build(node, blockScope, shadowed);
	} catch {
		return null;
	}
}

class Unsupported extends Error {}

const has = (table: object, key: string): boolean => Object.getOwnPropertyDescriptor(table, key) !== undefined;

function build(node: MathNode, block: Record<string, unknown>, shadowed: (name: string) => boolean): NativeFn {
	const n = node as MathNode & {
		value?: unknown;
		name?: string;
		fn?: string | MathNode;
		args?: MathNode[];
		content?: MathNode;
	};
	switch (node.type) {
		case "ConstantNode": {
			const v = n.value;
			if (typeof v !== "number") throw new Unsupported();
			return () => v;
		}
		case "ParenthesisNode":
			return build(n.content as MathNode, block, shadowed);
		case "SymbolNode": {
			const name = n.name as string;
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
		case "OperatorNode": {
			const op = n.fn as string;
			const args = (n.args ?? []).map((a) => build(a, block, shadowed));
			if (args.length === 1) {
				const [a] = args;
				if (op === "unaryMinus") return (s) => -a(s);
				if (op === "unaryPlus") return a;
				throw new Unsupported();
			}
			if (args.length === 2) {
				const [a, b] = args;
				switch (op) {
					case "add":
						return (s) => a(s) + b(s);
					case "subtract":
						return (s) => a(s) - b(s);
					case "multiply":
						return (s) => a(s) * b(s);
					case "divide":
						return (s) => a(s) / b(s);
					case "pow":
						return (s) => Math.pow(a(s), b(s));
					case "mod": {
						const f = BINARY.mod;
						return (s) => f(a(s), b(s));
					}
				}
			}
			throw new Unsupported();
		}
		case "FunctionNode": {
			const fnNode = n.fn as MathNode & { name?: string };
			if (fnNode.type !== "SymbolNode") throw new Unsupported();
			const name = fnNode.name as string;
			if (shadowed(name) || block[name] !== undefined) throw new Unsupported();
			const args = (n.args ?? []).map((a) => build(a, block, shadowed));
			if (args.length === 1 && has(UNARY, name)) {
				const f = UNARY[name];
				const [a] = args;
				return (s) => f(a(s));
			}
			if (args.length === 2 && has(BINARY, name)) {
				const f = BINARY[name];
				const [a, b] = args;
				return (s) => f(a(s), b(s));
			}
			if (args.length >= 1 && has(VARIADIC, name)) {
				const f = VARIADIC[name];
				if (args.length === 2) {
					const [a, b] = args;
					return (s) => f(a(s), b(s));
				}
				return (s) => f(...args.map((a) => a(s)));
			}
			throw new Unsupported();
		}
		default:
			throw new Unsupported();
	}
}
