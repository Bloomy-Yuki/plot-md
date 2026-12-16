// Random numbers in plots.
//
// random(), randomInt() and randn() draw from a stream that starts again for every frame,
// from the block's seed and the slider values. So every slider position (every tick of an
// animation) gets new numbers, and the same position always gives the same frame: the sharp
// frame after a drag matches the draft, a theme change doesn't reshuffle, and a saved GIF
// shows what the note shows.
//
// noise(k, …) and gnoise(k, …) depend only on their arguments and the seed: the step at
// n = 17 of a random walk is the same in every frame, so the walk grows while a slider
// plays instead of being redrawn from scratch.
// (Self-contained, like the other leaf modules, so the tests can load it directly.)

/** The functions this module provides, as they are called in formulas. */
export const RANDOM_FUNCTIONS = ["random", "randomInt", "randn", "noise", "gnoise"] as const;

/** Formula text that calls one of the functions (for cache keys and the default seed). */
const CALLS_RANDOM = /(^|[^A-Za-z0-9_.])(random|randomInt|randn|noise|gnoise)\s*\(/;
/** Formula text that calls one of the functions whose value changes from call to call. */
const CALLS_STREAM = /(^|[^A-Za-z0-9_.])(random|randomInt|randn)\s*\(/;

export function usesRandom(text: string): boolean {
	return CALLS_RANDOM.test(text);
}

/** True if the formula draws from the frame's stream (random, randomInt, randn), so it has no fixed value at a point. */
export function usesRandomStream(text: string): boolean {
	return CALLS_STREAM.test(text);
}

// ---------------------------------------------------------------------------------------
// Hashing (MurmurHash3, 32 bits) of numbers by their exact value
// ---------------------------------------------------------------------------------------

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

function mix(h: number, k: number): number {
	k = Math.imul(k, 0xcc9e2d51);
	k = (k << 15) | (k >>> 17);
	k = Math.imul(k, 0x1b873593);
	h ^= k;
	h = (h << 13) | (h >>> 19);
	return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function finish(h: number, bytes: number): number {
	h ^= bytes;
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	h ^= h >>> 16;
	return h >>> 0;
}

/** 32-bit hash of numbers by their exact values (-0 counts as 0), under a 32-bit seed. */
export function hashNumbers(seed: number, values: readonly number[]): number {
	let h = seed | 0;
	for (const v of values) {
		f64[0] = v === 0 ? 0 : v;
		h = mix(h, u32[0]);
		h = mix(h, u32[1]);
	}
	return finish(h, values.length * 8);
}

function hashText(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = mix(h, text.charCodeAt(i));
	return finish(h, text.length);
}

const TWO_32 = 4294967296;

/** A block's seed (the number after `seed:`, or a random one) as the 32 bits the hashes use. */
export function blockSeed(seed: number): number {
	return hashNumbers(0x5eed, [seed]);
}

/** A fresh seed for a block without `seed:`; kept while the note stays open. */
export function newSeed(): number {
	return Math.floor(Math.random() * TWO_32);
}

/** The seed of one frame: the block's seed and the slider values (in name order). */
export function frameSeed(seed32: number, sliders: Readonly<Record<string, number>>): number {
	const words: number[] = [];
	for (const name of Object.keys(sliders).sort()) words.push(hashText(name), sliders[name]);
	return hashNumbers(seed32, words);
}

/**
 * Reads a `seed: n` option line. Returns null for other lines, the number for a seed line,
 * and throws for a seed that is not a number.
 */
export function parseSeedOption(line: string): number | null {
	const m = line.match(/^seed\s*:\s*(.*)$/i);
	if (!m) return null;
	const text = m[1].trim();
	const v = Number(text);
	if (text === "" || !Number.isFinite(v)) throw new Error("use seed: and a number, like seed: 42");
	return v;
}

// ---------------------------------------------------------------------------------------
// The functions
// ---------------------------------------------------------------------------------------

export interface BlockRandom {
	random: (...args: unknown[]) => number;
	randomInt: (...args: unknown[]) => number;
	randn: (...args: unknown[]) => number;
	noise: (...args: unknown[]) => number;
	gnoise: (...args: unknown[]) => number;
}

/** An argument as a real number, as mathjs or the native evaluators pass it. */
function real(v: unknown, fn: string): number {
	if (typeof v === "number") return v;
	if (typeof v === "boolean") return v ? 1 : 0;
	if (v && typeof v === "object" && "re" in v && "im" in v && (v as { im: number }).im === 0) {
		return (v as { re: number }).re;
	}
	throw new Error(`${fn} takes real numbers`);
}

/** Standard normal value from two uniform values u1 in (0, 1] and u2 in [0, 1) (Box–Muller). */
function normal(u1: number, u2: number): number {
	return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * The random functions of one frame of a block. `seed32` is the block's seed (blockSeed) and
 * `frame` the frame's (frameSeed). mathjs' signatures: random(), random(max),
 * random(min, max); randomInt(max), randomInt(min, max), max not included.
 */
export function blockRandom(seed32: number, frame: number): BlockRandom {
	// splitmix32: a counter put through an avalanche; every 32-bit start is a good stream.
	let state = frame | 0;
	const next = (): number => {
		state = (state + 0x9e3779b9) | 0;
		let z = state;
		z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
		z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
		return ((z ^ (z >>> 15)) >>> 0) / TWO_32;
	};
	const keys = (args: unknown[], fn: string): number[] => {
		if (args.length === 0) throw new Error(`${fn} needs at least one argument, like ${fn}(n)`);
		return args.map((a) => real(a, fn));
	};
	// Two independent hashes of the same arguments, for the two uniform values of gnoise.
	const salt1 = hashNumbers(seed32, [1]);
	const salt2 = hashNumbers(seed32, [2]);
	return {
		random: (...args) => {
			const u = next();
			if (args.length === 0) return u;
			if (args.length === 1) return real(args[0], "random") * u;
			if (args.length === 2) {
				const lo = real(args[0], "random");
				return lo + (real(args[1], "random") - lo) * u;
			}
			throw new Error("use random(), random(max) or random(min, max)");
		},
		randomInt: (...args) => {
			if (args.length !== 1 && args.length !== 2) throw new Error("use randomInt(max) or randomInt(min, max)");
			const lo = args.length === 2 ? real(args[0], "randomInt") : 0;
			const hi = real(args[args.length - 1], "randomInt");
			return Math.floor(lo + (hi - lo) * next());
		},
		randn: (...args) => {
			if (args.length !== 0 && args.length !== 2) throw new Error("use randn() or randn(mean, sd)");
			const z = normal(1 - next(), next());
			if (args.length === 0) return z;
			return real(args[0], "randn") + real(args[1], "randn") * z;
		},
		noise: (...args) => {
			const k = keys(args, "noise");
			if (k.some(Number.isNaN)) return NaN;
			return hashNumbers(seed32, k) / TWO_32;
		},
		gnoise: (...args) => {
			const k = keys(args, "gnoise");
			if (k.some(Number.isNaN)) return NaN;
			return normal(1 - hashNumbers(salt1, k) / TWO_32, hashNumbers(salt2, k) / TWO_32);
		},
	};
}
