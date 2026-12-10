// Block-level helpers: inline comments, parameter lines and slider options.
// Pure string handling so it can be unit-tested without Obsidian.

/** Removes a trailing `// comment`, ignoring `//` inside quoted labels. */
export function stripInlineComment(line: string): string {
	let quote: string | null = null;
	for (let i = 0; i < line.length - 1; i++) {
		const ch = line[i];
		if (quote) {
			if (ch === quote) quote = null;
		} else if (ch === '"' || ch === "'") {
			// A prime after a letter or ')' (y', f'(x)) is not a quote.
			const prev = i > 0 ? line[i - 1] : "";
			if (ch === "'" && /[A-Za-z0-9_)′'\]]/.test(prev)) continue;
			quote = ch;
		} else if (ch === "/" && line[i + 1] === "/") {
			return line.slice(0, i).trimEnd();
		}
	}
	return line;
}

/** Names that are variables or constants, never parameters. */
const RESERVED = new Set([
	"x", "y", "z", "r", "w", "t", "e", "i", "pi", "theta", "phi", "range", "height",
]);

export interface ParameterLine {
	name: string;
	expr: string;
	/** Bracket contents after the expression, e.g. "slider: 0..5, step: 0.1". */
	options: string;
}

/**
 * Recognises `a = 2` or `a = 1 [slider: 0..5]`: a single identifier on the left that is not a
 * plotting variable, and a right-hand side without x, y, z or t. Returns null otherwise.
 */
export function parseParameterLine(line: string): ParameterLine | null {
	const m = line.match(/^([A-Za-z][A-Za-z0-9_]*)\s*=\s*([^=<>[]+?)\s*(?:\[([^\]]*)\])?\s*$/);
	if (!m) return null;
	const [, name, expr, options = ""] = m;
	if (RESERVED.has(name.toLowerCase())) return null;
	// A plot variable anywhere, also after a number (2x): not a parameter.
	for (const m of expr.matchAll(/[A-Za-z_][A-Za-z0-9_]*(\s*\()?/g)) {
		if (!m[1] && /^[xyzt]$/.test(m[0])) return null;
	}
	return { name, expr, options };
}

export interface SliderSpec {
	min: number;
	max: number;
	step: number;
	/** Show a ▶ button that sweeps the value through the range. */
	play?: boolean;
	/** Seconds for one sweep from min to max (default 5). */
	duration?: number;
	/** Sweep back and forth instead of jumping back to min. */
	bounce?: boolean;
}

/**
 * Reads `slider`, `slider: a..b`, `step: s` and the animation options `play`,
 * `duration: s` (or `play: s`) and `bounce` from a parameter's options.
 * Any animation option implies `slider`.
 * `evalNumber` turns bound expressions like `2*pi` into numbers.
 * Returns null when the options do not ask for a slider.
 */
export function parseSliderSpec(
	options: string,
	value: number,
	evalNumber: (expr: string) => number
): SliderSpec | null {
	const tokens = splitTopLevel(options).map((t) => t.trim()).filter(Boolean);
	let wanted = false;
	let min = Math.min(0, value - 5);
	let max = Math.max(1, value + 5);
	let step: number | null = null;
	let play = false;
	let bounce = false;
	let duration: number | null = null;
	for (const tok of tokens) {
		const durM = tok.match(/^(?:duration|play)\s*:\s*(.+?)\s*s?$/i);
		if (/^(play|animate)$/i.test(tok)) {
			wanted = play = true;
			continue;
		}
		if (/^bounce$/i.test(tok)) {
			wanted = play = bounce = true;
			continue;
		}
		if (durM) {
			const d = evalNumber(durM[1]);
			if (!(Number.isFinite(d) && d > 0)) throw new Error(`duration must be a positive number of seconds`);
			wanted = play = true;
			duration = d;
			continue;
		}
		const range = tok.match(/^slider\s*:\s*(.+?)\s*\.\.\s*(.+)$/i);
		const stepM = tok.match(/^step\s*:\s*(.+)$/i);
		if (range) {
			wanted = true;
			const a = evalNumber(range[1]);
			const b = evalNumber(range[2]);
			if (!(Number.isFinite(a) && Number.isFinite(b) && a < b)) {
				throw new Error(`slider range "${range[1]}..${range[2]}" must be increasing numbers`);
			}
			min = a;
			max = b;
		} else if (/^slider$/i.test(tok)) {
			wanted = true;
		} else if (stepM) {
			const s = evalNumber(stepM[1]);
			if (!(Number.isFinite(s) && s > 0)) throw new Error(`step must be a positive number`);
			step = s;
		}
	}
	if (!wanted) return null;
	const spec: SliderSpec = { min, max, step: step ?? niceSliderStep(max - min) };
	if (play) {
		spec.play = true;
		spec.duration = duration ?? 5;
		if (bounce) spec.bounce = true;
	}
	return spec;
}

/** About 200 positions across the range, rounded to 1, 2 or 5 × 10^k. */
export function niceSliderStep(span: number): number {
	const raw = span / 200;
	const mag = Math.pow(10, Math.floor(Math.log10(raw)));
	const norm = raw / mag;
	return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
}

/** Formats a slider value with as many decimals as its step needs. */
export function formatSliderValue(value: number, step: number): string {
	// As many decimals as the step needs: 0.25 → 2, 0.125 → 3, 2.5 → 1 (at most 6).
	let decimals = 0;
	while (decimals < 6) {
		const scaled = step * 10 ** decimals;
		if (Math.abs(scaled - Math.round(scaled)) <= 1e-9 * Math.max(1, scaled)) break;
		decimals++;
	}
	return value.toFixed(decimals);
}

export interface SweepSpec {
	min: number;
	max: number;
	step: number;
	/** Seconds for one sweep from min to max. */
	duration: number;
	bounce: boolean;
}

/**
 * Slider values for one loop of the animation at `fps` frames per second: min up to (not
 * including) max, or for `bounce` min → max → back to just above min. The GIF or video
 * then loops without a repeated frame. Values are snapped to the slider step like the
 * play button does.
 */
export function sweepValues(spec: SweepSpec, fps: number): number[] {
	const { min, max, step } = spec;
	const n = Math.max(2, Math.round(spec.duration * fps));
	const total = spec.bounce ? 2 * n : n;
	const out: number[] = [];
	for (let i = 0; i < total; i++) {
		const p = i / n;
		const t = spec.bounce ? (p <= 1 ? p : 2 - p) : p;
		const v = min + t * (max - min);
		const snapped = step > 0 ? min + Math.round((v - min) / step) * step : v;
		out.push(Number(Math.min(max, Math.max(min, snapped)).toFixed(10)));
	}
	return out;
}

/** Splits at commas outside parentheses, so `slider: 0..max(1, a)` stays one option. */
function splitTopLevel(text: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === "(") depth++;
		else if (c === ")") depth = Math.max(0, depth - 1);
		else if (c === "," && depth === 0) {
			out.push(text.slice(start, i));
			start = i + 1;
		}
	}
	out.push(text.slice(start));
	return out;
}
