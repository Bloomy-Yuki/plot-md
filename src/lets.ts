// `let` definitions: named sub-expressions and helper functions that are never drawn.
//
//   let rho = 8 sqrt(x^2 + y^2)
//   let R(u, l) = u^(2l) exp(-u)
//   heatmap(R(rho, 2) legendre(2, 0, x / sqrt(x^2 + y^2))^2)
//
// Definitions are expanded as text before anything else reads a line: each use becomes
// the definition in parentheses, with a function's arguments put in for its parameters.
// Because the expansion is plain formula text, a let may use x, y, t and z (they mean the
// point being drawn where the let is used), parameters, sliders and earlier lets, and the
// expanded lines go through the usual parsing (curve, heatmap, region, ... detection,
// fast evaluation, derivatives) unchanged.

export interface LetDef {
	name: string;
	/** Parameter names for a function (`let R(u, l) = ...`), null for a variable. */
	params: string[] | null;
	/**
	 * The names the parameters have inside `body`: unique placeholders, so a parameter
	 * named like a variable inside an earlier let (`x` in rho) doesn't capture it.
	 */
	slots?: string[];
	/** Fully expanded body (earlier lets already put in). */
	body: string;
	/** Index of the defining line. */
	line: number;
}

export interface LetExpansion {
	/** The block's lines with every let used put in; let lines are left as written. */
	lines: string[];
	/** Indices of let lines (not to be drawn or parsed further). */
	letLines: Set<number>;
	errors: Array<{ line: number; message: string }>;
	defs: Map<string, LetDef>;
}

export interface LetOptions {
	/**
	 * Why `name` cannot be defined with let (a built-in function or constant, a parameter,
	 * ...), or null if it is free.
	 */
	taken?: (name: string) => string | null;
	/** Whether `name` is a function, so `name rho` is a call, not a product. */
	isFunction?: (name: string) => boolean;
}

const LET_LINE = /^let\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:\(([^)]*)\))?\s*=\s*(.+?)\s*$/;
/** Plot variables and words the plot syntax gives a meaning. */
const RESERVED = new Set([
	"x", "y", "z", "t", "r", "w", "e", "i", "pi", "theta", "phi", "tau", "range", "height", "let", "text", "seq",
]);
/**
 * `name(params) = …`: a definition of a function (f(x) = …) or a sequence (a(n) = …,
 * u(n + 1) = …, C(n, k) = …). Groups: the name, the parameters.
 */
const DEFINITION = /^([A-Za-z][A-Za-z0-9_]*)\s*\(((?:\s*[A-Za-z_][A-Za-z0-9_]*\s*(?:[+-]\s*\d+\s*)?,)*\s*[A-Za-z_][A-Za-z0-9_]*\s*(?:[+-]\s*\d+\s*)?)\)\s*=(?!=)/;
/** Calls that bind an index in their first argument: sum(term, k: a..b), prod(…), seq(…). */
const BINDERS = new Set(["sum", "prod", "seq"]);
/** Option lines (`title: ...`, `xlabel: ...`, `range: [...]`): free text, never expanded. */
const OPTION_LINE = /^[A-Za-z]+\s*:/;

export function isLetLine(line: string): boolean {
	return /^let\s/.test(line);
}

/** Expands the let definitions of a block into its other lines. */
export function expandLets(lines: string[], opts: LetOptions = {}): LetExpansion {
	const defs = new Map<string, LetDef>();
	const letLines = new Set<number>();
	const errors: LetExpansion["errors"] = [];
	const isFunction = (name: string) => defs.get(name)?.params != null || opts.isFunction?.(name) === true;
	// Names of f(x) = ... and a(n) = ... definitions, which the plugin registers itself.
	const curveDefs = new Map<string, string>();
	for (const line of lines) {
		const m = line.match(DEFINITION);
		if (m && !curveDefs.has(m[1])) curveDefs.set(m[1], m[2].trim());
	}

	lines.forEach((line, idx) => {
		if (!isLetLine(line)) return;
		letLines.add(idx);
		const m = line.match(LET_LINE);
		if (!m) {
			errors.push({ line: idx, message: "use let name = expression or let name(a, b) = expression" });
			return;
		}
		const [, name, paramText, bodyText] = m;
		const params = paramText === undefined ? null : paramText.split(",").map((p) => p.trim());
		try {
			if (RESERVED.has(name)) throw new Error(`"${name}" is a plot variable or keyword; choose another name`);
			if (defs.has(name)) throw new Error(`"${name}" is already defined by an earlier let`);
			if (curveDefs.has(name)) throw new Error(`"${name}" is already defined as ${name}(${curveDefs.get(name)}) = ...`);
			const reason = opts.taken?.(name);
			if (reason) throw new Error(`"${name}" ${reason}; choose another name`);
			if (params) {
				if (params.length === 0 || params.some((p) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(p))) {
					throw new Error(`let ${name}(...) needs parameter names like let ${name}(u, v) = ...`);
				}
				if (new Set(params).size !== params.length) throw new Error(`let ${name}: parameter names must differ`);
			}
			// Parameters become placeholders before earlier lets go in: they hide lets of the
			// same name, and an earlier let's own x or t stays the point being drawn.
			const slots = params?.map((_, i) => `__let${idx}_${i}`);
			const renamed = params && slots ? renameIdentifiers(bodyText, new Map(params.map((p, i) => [p, slots[i]]))) : bodyText;
			const body = substitute(renamed, defs, isFunction);
			if (identifiers(body).has(name)) {
				throw new Error(`let ${name} uses itself; a let can only use lets defined above it`);
			}
			defs.set(name, { name, params, slots, body, line: idx });
		} catch (err) {
			errors.push({ line: idx, message: (err as Error).message });
		}
	});

	const out = lines.map((line, idx) => {
		if (letLines.has(idx) || defs.size === 0 || OPTION_LINE.test(line)) return line;
		// Only the formula part: labels and modifiers in the trailing [...] stay as written.
		const m = line.match(/^(.*?)(\s*\[[^\]]*\]\s*)?$/);
		const body = m?.[1] ?? line;
		const tail = m?.[2] ?? "";
		try {
			// name(n, k) = formula: the parameters hide lets of the same name; the left side stays.
			const def = body.match(DEFINITION);
			if (def) {
				const inner = new Map(defs);
				for (const p of def[2].split(",")) inner.delete(p.trim().replace(/\s*[+-]\s*\d+$/, ""));
				return def[0] + substitute(body.slice(def[0].length), inner, isFunction) + tail;
			}
			return substitute(body, defs, isFunction) + tail;
		} catch (err) {
			errors.push({ line: idx, message: (err as Error).message });
			return line;
		}
	});
	return { lines: out, letLines, errors, defs };
}

/** Puts the definitions in `defs` into `text`. */
export function substitute(
	text: string,
	defs: Map<string, LetDef>,
	isFunction: (name: string) => boolean = () => false
): string {
	let out = "";
	// The previous token, to tell `a0 rho` (product) from `sin rho` (call).
	let prevIdent: string | null = null;
	let i = 0;
	const n = text.length;
	const emitGroup = (group: string) => {
		// mathjs reads `name (...)` as a call: make a product explicit after a plain name.
		if (prevIdent !== null && !isFunction(prevIdent)) out += "* ";
		out += group;
		prevIdent = null;
	};
	while (i < n) {
		const ch = text[i];
		if (ch === '"') {
			// A quoted string (the label of text(x, y, "...")) stays as written.
			const close = text.indexOf('"', i + 1);
			const end = close < 0 ? n : close + 1;
			out += text.slice(i, end);
			prevIdent = null;
			i = end;
			continue;
		}
		if (/[A-Za-z_]/.test(ch)) {
			let j = i + 1;
			while (j < n && /[A-Za-z0-9_]/.test(text[j])) j++;
			const name = text.slice(i, j);
			// sum(term, k: a..b): the index hides a let of the same name in the term (not in the bounds).
			if (BINDERS.has(name) && !defs.has(name)) {
				let k = j;
				while (k < n && text[k] === " ") k++;
				const close = text[k] === "(" ? matchingParen(text, k) : -1;
				const args = close > 0 ? splitArgs(text.slice(k + 1, close)) : [];
				const binding = args.length === 2 ? args[1].match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]*)$/) : null;
				if (binding) {
					const inner = new Map(defs);
					inner.delete(binding[1]);
					out += `${name}(${substitute(args[0], inner, isFunction)}, ${binding[1]}: ${substitute(binding[2], defs, isFunction)})`;
					prevIdent = null;
					i = close + 1;
					continue;
				}
			}
			const def = defs.get(name);
			if (def?.params) {
				let k = j;
				while (k < n && text[k] === " ") k++;
				if (text[k] === "(") {
					const close = matchingParen(text, k);
					if (close < 0) throw new Error(`missing ")" after ${name}(`);
					const args = splitArgs(text.slice(k + 1, close)).map((a) => substitute(a, defs, isFunction));
					if (args.length !== def.params.length) {
						throw new Error(
							`${name} takes ${def.params.length} argument${def.params.length === 1 ? "" : "s"} (${def.params.join(", ")}), got ${args.length}`
						);
					}
					// The arguments go in for the parameters like let variables, with the same
					// care for products (`a u` with u = (...) must not become a call).
					const slots = def.slots ?? def.params;
					const values = new Map<string, LetDef>(
						slots.map((p, idx) => [p, { name: p, params: null, body: args[idx], line: def.line }])
					);
					emitGroup(`(${substitute(def.body, values, isFunction)})`);
					i = close + 1;
					continue;
				}
				throw new Error(`${name} is a let function; call it as ${name}(${def.params.join(", ")})`);
			}
			if (def) {
				emitGroup(`(${def.body})`);
				i = j;
				continue;
			}
			out += name;
			prevIdent = name;
			i = j;
			continue;
		}
		if (/[0-9.]/.test(ch)) {
			// A number, so `2rho` reads as 2 times rho and `1e5` stays a number.
			let j = i;
			while (j < n && /[0-9.]/.test(text[j])) j++;
			if (/[eE]/.test(text[j] ?? "") && /^[eE][+-]?[0-9]/.test(text.slice(j, j + 3))) {
				j++;
				if (/[+-]/.test(text[j])) j++;
				while (j < n && /[0-9]/.test(text[j])) j++;
			}
			out += text.slice(i, j);
			prevIdent = null;
			i = j;
			continue;
		}
		out += ch;
		if (ch !== " " && ch !== "\t") prevIdent = null;
		i++;
	}
	return out;
}

/** Renames whole identifiers (not parts of longer names, not the e in 1e5). */
function renameIdentifiers(text: string, names: Map<string, string>): string {
	return text.replace(/[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+/g, (tok) => names.get(tok) ?? tok);
}

function identifiers(text: string): Set<string> {
	return new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
}

/** Index of the parenthesis closing the one at `open`, or -1. */
function matchingParen(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") {
			depth--;
			if (depth === 0) return c === ")" ? i : -1;
		}
	}
	return -1;
}

/** Splits at commas outside brackets. */
function splitArgs(text: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") depth--;
		else if (c === "," && depth === 0) {
			out.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	const last = text.slice(start).trim();
	if (last || out.length) out.push(last);
	return out;
}
