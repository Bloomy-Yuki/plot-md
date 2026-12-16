import {
	App,
	finishRenderMath,
	loadMathJax,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	Menu,
	Notice,
	Plugin,
	PluginSettingTab,
	renderMath,
	Setting,
	type SettingDefinition,
	type SettingDefinitionItem,
} from "obsidian";
import {
	add as mAdd,
	compile,
	complex,
	divide as mDivide,
	erf as mErf,
	EvalFunction,
	gamma as mGamma,
	type Complex,
	lgamma as mLgamma,
	multiply as mMultiply,
	parse,
} from "mathjs";
import {
	COMPLEX_STYLES,
	ComplexStyle,
	domainColor,
	equalAspectPlotHeight,
	erfComplex,
	formatComplex,
	formatImaginaryTick,
	toComplexParts,
	usesComplexVariable,
	zetaComplex,
} from "./complex";
import { encodeGif, encodeVideo, ExportCancelled, type FrameSource } from "./animexport";
import { expandLets, substitute, type LetDef, type LetExpansion } from "./lets";
import { addSide, fillValues, parseTextCall, SIDE_WORDS, type LabelSides } from "./annotate";
import {
	argumentKey,
	makeSequence,
	parseDefinition,
	parseInitialValue,
	tailCalls,
	type Definition,
	type TailState,
} from "./recurrence";
import {
	compileWithSeries,
	MAX_SEQ_OBJECTS,
	parseSeqCall,
	rewriteSeries,
	seriesCount,
	seriesIndexNames,
	SERIES_SCOPE,
} from "./series";
import { NATIVE_FALLBACK, nativeReal, POINT_FALLBACK, type NativeFn } from "./fastfn";
import { LayeredScope } from "./scope";
import {
	COMPLEX_FALLBACK,
	COMPLEX_POINT_FALLBACK,
	complexValue,
	isComplexValue,
	nativeComplex,
	type NativeComplexFn,
} from "./fastcomplex";
import { COLORMAPS, colorAt, colormapLut, heatRange, isColormapName, type HeatColoring, type RGB } from "./colormap";
import {
	cauchyCoefficients,
	derivativeAt,
	evalPolynomial,
	ExprNode,
	numericDerivative,
	RIEMANN_RULES,
	RiemannPiece,
	RiemannRule,
	riemannSum,
	taylorCoefficients,
	UnsupportedError,
	UserFunction,
} from "./calculus";
import { marchingSquares, niceLevels, Polyline, sampleGrid } from "./implicit";
import { Arrow, fieldArrows, isPhaseLine, parsePhaseSystem, PlaneField, traceOrbit } from "./fields";
import {
	continuousAt,
	findBraceGroups,
	findDiscontinuities,
	findExtrema,
	findInflections,
	findRoots,
	formatCoordinate,
	makeAntiderivative,
	MarkedPoint,
	parsePiecewise,
	piecewiseToConditional,
} from "./analysis";
import {
	AxisOptions,
	defaultAxisOptions,
	fitEqualAspect,
	hasMath,
	logRange,
	logTicks,
	MAX_RESOLUTION,
	MIN_RESOLUTION,
	parseAxisOption,
	piTicks,
	splitMath,
	texToPlain,
	Tick,
	visibleLength,
} from "./axes";
import {
	formatSliderValue,
	parseParameterLine,
	parseSliderSpec,
	SliderSpec,
	stripInlineComment,
	sweepValues,
} from "./params";
import {
	groupConditions,
	interpolateCurve,
	isOdeLine,
	OdeCurve,
	OdeOrder,
	OdeRhs,
	parseOdeSpec,
	solveOde,
	InitialState,
} from "./ode";
import { hermite, laguerre, legendre } from "./orthopoly";
import {
	blockRandom,
	blockSeed,
	frameSeed,
	newSeed,
	parseSeedOption,
	usesRandom,
	usesRandomStream,
	type BlockRandom,
} from "./random";

/**
 * Replacement for mathjs' zeta, passed in through the evaluation scope.
 * mathjs' own zeta takes ~1 ms per complex call (~0.3 ms real), which would
 * make a domain coloring take minutes; this one takes a few microseconds.
 */
function fastZeta(arg: unknown): unknown {
	const s = toComplexParts(arg);
	if (!s) throw new Error("zeta expects a number or a complex number");
	const w = zetaComplex(s);
	// Zeta is real on the real axis; drop rounding noise in the imaginary part.
	if (typeof arg === "number") return w.re;
	return complexValue(w.re, w.im);
}

/** erf for real and complex arguments (mathjs' erf is real-only). */
function erfAny(arg: unknown): unknown {
	if (typeof arg === "number") return mErf(arg);
	const z = toComplexParts(arg);
	if (!z) throw new Error("erf expects a number or a complex number");
	const w = erfComplex(z);
	return complexValue(w.re, w.im);
}

/** Euler Beta function B(a, b) = Γ(a) Γ(b) / Γ(a + b), real or complex. */
function betaAny(a: unknown, b: unknown): unknown {
	if (typeof a === "number" && typeof b === "number") {
		const direct = mGamma(a) * mGamma(b) / mGamma(a + b);
		if (Number.isFinite(direct)) return direct;
		if (a > 0 && b > 0) return Math.exp(mLgamma(a) + mLgamma(b) - mLgamma(a + b));
		return direct;
	}
	// Complex (or mixed) arguments: mathjs handles a number next to a Complex at runtime.
	const ca = a as Complex;
	const cb = b as Complex;
	return mDivide(mMultiply(mGamma(ca), mGamma(cb)), mGamma(mAdd(ca, cb)));
}

/** What a name means to mathjs on its own (a function, a constant, or undefined); see expandBlockLets. */
const BUILTIN_CACHE = new Map<string, unknown>();

/**
 * Functions that override or extend mathjs wherever plot expressions are evaluated. The
 * random functions here (seed 0) are only a fallback: every block puts its own, seeded for
 * the frame, into its scope (see blockRandomFor).
 */
const SCOPE_OVERRIDES = {
	zeta: fastZeta,
	erf: erfAny,
	beta: betaAny,
	laguerre,
	legendre,
	hermite,
	...blockRandom(blockSeed(0), 0),
};

/** What a name means to mathjs or the plugin on its own: a function, a constant, or undefined. */
function builtin(name: string): unknown {
	if (name in SCOPE_OVERRIDES) return SCOPE_OVERRIDES[name as keyof typeof SCOPE_OVERRIDES];
	if (BUILTIN_CACHE.has(name)) return BUILTIN_CACHE.get(name);
	let v: unknown;
	try {
		v = compile(name).evaluate({}) as unknown;
		// Unit names (m, s, g, cm, ...) evaluate to units; they don't block a let name.
		if (v && typeof v === "object" && (v as { type?: string }).type === "Unit") v = undefined;
	} catch {
		v = undefined;
	}
	BUILTIN_CACHE.set(name, v);
	return v;
}

/** A value of a formula in a label as a number: real numbers only, else NaN ("undefined"). */
function labelNumber(v: unknown): number {
	if (typeof v === "number") return v;
	if (typeof v === "boolean") return v ? 1 : 0;
	if (v && typeof v === "object" && "re" in v && "im" in v) {
		const c = v as { re: number; im: number };
		return c.im === 0 ? c.re : NaN;
	}
	return NaN;
}

/**
 * A compiled formula that may also carry native evaluators: `real` for real points (see
 * fastfn.ts), and `complex` for f(z), built on first use (null: not possible).
 */
type FastEvalFunction = EvalFunction & {
	real?: NativeFn;
	complex?: NativeComplexFn | null;
	makeComplex?: () => NativeComplexFn | null;
};

/**
 * Per-block evaluation context: parameters (`a = 2`, sliders) and user functions
 * (`f(x) = ...`, plus their derivatives `f'`, `f''`). Every expression compiled for the
 * block sees this scope.
 */
interface BlockContext {
	scope: Record<string, unknown>;
	defs: Map<string, UserFunction>;
	/** Changes whenever a parameter value changes; part of image cache keys. */
	key: string;
	/** Counter for the helper functions behind piecewise definitions. */
	pieces?: number;
	/** The block's let definitions, for formulas in labels (\val{...}), which are not expanded. */
	lets?: Map<string, LetDef>;
}

/** Slider shown above a plot. */
interface SliderDef extends SliderSpec {
	name: string;
	value: number;
}

type LineStyle = "solid" | "dashed" | "dotted" | "dashdot";
type ThemeMode = "auto" | "dark" | "light";

interface QuickPlotSettings {
	codeBlockLanguage: string;
	themeMode: ThemeMode;
	defaultLineStyle: LineStyle;
	strokeWidth: number;
	autoExpandAxes: boolean;
	defaultXMin: number;
	defaultXMax: number;
	defaultYMin: number;
	defaultYMax: number;
	darkPalette: string[];
	lightPalette: string[];
	showLegend: boolean;
	showHoverCoords: boolean;
	logIsBase10: boolean;
	maxWidthPx: number;
	complexStyle: ComplexStyle;
	/** Image resolution (pixels per SVG unit); named complexQuality for saved settings' sake. */
	complexQuality: number;
	/** Draw slow plots at a lower resolution while a slider moves (see draftRender). */
	animationDrafts: boolean;
	heatmapColormap: string;
	showExportButtons: boolean;
	markDiscontinuities: boolean;
}

const DEFAULT_SETTINGS: QuickPlotSettings = {
	codeBlockLanguage: "plot",
	themeMode: "auto",
	defaultLineStyle: "solid",
	strokeWidth: 2.6,
	autoExpandAxes: true,
	defaultXMin: -15,
	defaultXMax: 15,
	defaultYMin: -5,
	defaultYMax: 5,
	darkPalette: [
		"#ff5a65",
		"#22d3ee",
		"#c084fc",
		"#34d399",
		"#fbbf24",
		"#f472b6",
	],
	lightPalette: [
		"#cc0011",
		"#0284c7",
		"#7c3aed",
		"#059669",
		"#d97706",
		"#db2777",
	],
	showLegend: false,
	showHoverCoords: true,
	logIsBase10: false,
	maxWidthPx: 0,
	complexStyle: "bands",
	complexQuality: 0.5,
	animationDrafts: true,
	heatmapColormap: "viridis",
	showExportButtons: true,
	markDiscontinuities: true,
};

const NAMED_COLORS_DARK: Record<string, string> = {
	red: "#ff5a65",
	cyan: "#22d3ee",
	purple: "#c084fc",
	violet: "#c084fc",
	blue: "#60a5fa",
	green: "#34d399",
	orange: "#fb923c",
	amber: "#fbbf24",
	yellow: "#facc15",
	pink: "#f472b6",
	teal: "#2dd4bf",
	white: "#e2e8f0",
	gray: "#94a3b8",
	grey: "#94a3b8",
};

const NAMED_COLORS_LIGHT: Record<string, string> = {
	red: "#cc0011",
	cyan: "#0284c7",
	purple: "#7c3aed",
	violet: "#7c3aed",
	blue: "#1d4ed8",
	green: "#059669",
	orange: "#d97706",
	amber: "#d97706",
	yellow: "#ca8a04",
	pink: "#db2777",
	teal: "#0d9488",
	black: "#111827",
	gray: "#6b7280",
	grey: "#6b7280",
};

const LINE_STYLES: Set<string> = new Set(["solid", "dashed", "dotted", "dashdot"]);
/** Variables and constants that are values, never functions: `x (x + 1)` is a product. */
const PLOT_VALUE_NAMES = new Set(["x", "y", "z", "t", "yp", "pi", "PI", "e", "E", "i", "tau", "phi", "theta"]);

/** Matches a free variable y (not part of a longer name). */
const USES_Y = /(^|[^A-Za-z0-9_])y([^A-Za-z0-9_]|$)/;

interface AxisBounds {
	xMin: number;
	xMax: number;
	yMin: number;
	yMax: number;
}

interface ParsedItem {
	kind:
		| "function"
		| "point"
		| "vline"
		| "area"
		| "parametric"
		| "complex"
		| "ode"
		| "implicit"
		| "inequality"
		| "contour"
		| "heatmap"
		| "vfield"
		| "phase"
		| "riemann"
		| "cgrid"
		| "marks"
		| "text";
	/** True if the line set a line style in brackets (inequalities default to dashed/solid by strictness). */
	lineStyleExplicit?: boolean;
	/** Implicit curves and regions: F(x, y) = lhs - rhs, region test by relation. */
	relation?: "<" | "<=" | ">" | ">=";
	/** Explicit contour levels. */
	levels?: number[];
	/** Vector fields: equal-length arrows. */
	unitArrows?: boolean;
	/** Phase portraits: starting points. */
	phaseStarts?: Array<{ x: number; y: number }>;
	riemannRule?: RiemannRule;
	riemannN?: number;
	riemannSum?: number;
	riemannPieces?: RiemannPiece[];
	/** Conformal grid: source rectangle and number of lines; second color for the vertical lines. */
	gridSource?: AxisBounds;
	gridLines?: number;
	secondColor?: string;
	/** Dots drawn with the item (tangent point, Taylor centre). */
	markers?: Array<{ x: number; y: number }>;
	/** roots / extrema / inflections / intersect: finds the points in the visible x-range. */
	markFinder?: (lo: number, hi: number) => MarkedPoint[];
	/** Show coordinates next to found points (off with [nolabel]). */
	showCoords?: boolean;
	/** Coordinate labels, placed together with the other labels; set while drawing. */
	pointLabels?: Array<{ x: number; y: number; text: string }>;
	/** Plain functions: look for jumps, holes and poles. Returns likely spots in [lo, hi]. */
	discontinuityHints?: (lo: number, hi: number) => number[];
	/** Preferred label position in SVG coordinates, set while drawing. */
	labelHint?: LabelCandidate;
	/** Evaluation context of the block (for heatmap cache keys and hover). */
	ctxKey?: string;
	/** Differential equations: y' = f(x, y) or y'' = f(x, y, y'). */
	odeOrder?: OdeOrder;
	odeStarts?: InitialState[];
	odeField?: boolean;
	/** Solutions computed while drawing; reused by the hover readout. */
	odeCurves?: OdeCurve[];
	complexStyle?: ComplexStyle;
	/** Heatmaps: colormap and fixed ends of the color scale. */
	heat?: HeatColoring;
	/** The formula after let expansion (also part of image cache keys). */
	rawLabel: string;
	/** The formula as written in the block, for legends and messages. */
	writtenLabel?: string;
	color: string;
	lineStyle: LineStyle;
	explicitColor?: string;
	colorIndex: number;
	label?: string;
	labelAtX?: number;
	/** Label placed exactly at this point (`text(x, y, ...)`, `[at: (x, y)]`), in plot coordinates. */
	labelAt?: { x: number; y: number };
	/** Side of `labelAt` the label sits on (`above`, `left`, ...); centered if unset. */
	labelSides?: LabelSides;
	/**
	 * Objects of a seq(...) line: the legend shows one entry, `seqLegend` on the first
	 * object; the others have `seqLegend` undefined and `inSeq` set.
	 */
	inSeq?: boolean;
	seqLegend?: string;
	fn?: EvalFunction;
	fn2?: EvalFunction;
	areaRange?: [number, number];
	point?: { x: number; y: number };
	vlineX?: number;
	paramX?: EvalFunction;
	paramY?: EvalFunction;
	paramRange?: [number, number];
}

interface LabelCandidate {
	x: number;
	y: number;
	anchor: "start" | "middle" | "end";
}

interface LabelBox {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

const SVG_WIDTH = 1000;
const PLOT_LEFT = 36;
const PLOT_RIGHT = 956;
const PLOT_TOP = 16;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;

/** Vertical geometry of one graph. Real plots use the fixed default; complex plots use equal axis scales. */
interface Layout {
	svgHeight: number;
	plotBottom: number;
	plotHeight: number;
	/** Label the y-axis even in the default window (set by the `height:` option). */
	forceYTicks?: boolean;
	/** Label the y-axis as imaginary (conformal grids in the w-plane). */
	imaginaryTicks?: boolean;
}

const DEFAULT_LAYOUT: Layout = { svgHeight: 320, plotBottom: 310, plotHeight: 310 - PLOT_TOP };
const LAYOUT_BOTTOM_MARGIN = 10;
/** A full-quality frame slower than this makes slider moves draw draft frames (see draftRender). */
const SLOW_FRAME_MS = 45;
/** Draft frames size their images so that computing them takes about this long. */
const DRAFT_RASTER_MS = 25;
/** Draft images keep at least this fraction of the full resolution in each direction. */
const MIN_DRAFT_SCALE = 0.25;
/** The full-quality frame follows this long after the last slider move. */
const SETTLE_MS = 250;
const COMPLEX_MIN_PLOT_HEIGHT = 160;
const COMPLEX_MAX_PLOT_HEIGHT = PLOT_WIDTH;
const COMPLEX_DEFAULT_BOUNDS: AxisBounds = { xMin: -3, xMax: 3, yMin: -2, yMax: 2 };
const COMPLEX_CACHE_LIMIT = 24;
/** Limits for the per-block `height:` option, in SVG units (the graph is 1000 units wide). */
const MIN_GRAPH_HEIGHT = 120;
const MAX_GRAPH_HEIGHT = 2000;

function layoutForPlotHeight(plotHeight: number): Layout {
	const plotBottom = PLOT_TOP + plotHeight;
	return { svgHeight: plotBottom + LAYOUT_BOTTOM_MARGIN, plotBottom, plotHeight };
}

const TIKZ_FONT_FAMILY =
	'"Latin Modern Roman", "CMU Serif", "KaTeX_Main", "Times New Roman", Times, serif';

export default class QuickPlotPlugin extends Plugin {
	settings: QuickPlotSettings = { ...DEFAULT_SETTINGS };
	private activeRenderers: Set<() => void> = new Set();

	async onload() {
		await this.loadSettings();
		// Labels may contain $...$; make sure MathJax is available before the first render.
		try {
			await loadMathJax();
		} catch {
			// Plain-text labels still work.
		}

		this.registerMarkdownCodeBlockProcessor(
			this.settings.codeBlockLanguage.trim() || "plot",
			(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
				this.renderGraphBlock(source, el, ctx.sourcePath);
				const render = () => {
					if (!el.isConnected) {
						this.activeRenderers.delete(render);
						return;
					}
					this.renderGraphBlock(source, el, ctx.sourcePath);
				};
				this.activeRenderers.add(render);
				// Forget the block when Obsidian discards it, so closed notes don't stay in memory
				// (with their images) until the next theme change.
				const child = new MarkdownRenderChild(el);
				child.register(() => this.activeRenderers.delete(render));
				ctx.addChild(child);
			}
		);

		this.registerEvent(
			this.app.workspace.on("css-change", () => {
				this.refreshAllGraphs();
			})
		);

		this.addSettingTab(new QuickPlotSettingTab(this.app, this));
	}

	refreshAllGraphs() {
		for (const render of Array.from(this.activeRenderers)) {
			render();
		}
	}

	async loadSettings() {
		const loaded = (await this.loadData()) as Partial<QuickPlotSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.refreshAllGraphs();
	}

	private isDarkTheme(): boolean {
		if (this.settings.themeMode === "dark") return true;
		if (this.settings.themeMode === "light") return false;
		return document.body.classList.contains("theme-dark");
	}

	private resolveColor(explicitToken: string | undefined, index: number, isDark: boolean): string {
		const palette = isDark ? this.settings.darkPalette : this.settings.lightPalette;
		const namedMap = isDark ? NAMED_COLORS_DARK : NAMED_COLORS_LIGHT;

		if (explicitToken) {
			const lower = explicitToken.toLowerCase();
			if (namedMap[lower]) return namedMap[lower];
			return explicitToken;
		}
		return palette[index % palette.length] || (isDark ? "#ff5a65" : "#cc0011");
	}

	/** Slider values per code block element, kept across theme re-renders. */
	private sliderValues: WeakMap<HTMLElement, Record<string, number>> = new WeakMap();
	/** Random seed per code block element (blocks without `seed:`): new when the note is opened. */
	private randomSeeds: WeakMap<HTMLElement, number> = new WeakMap();

	/** Splits a block into lines, dropping blank lines and full-line or trailing comments. */
	private blockLines(source: string): string[] {
		return source
			.split("\n")
			.map((l) => l.trim())
			.filter((l) => l.length > 0 && !l.startsWith("//") && !l.startsWith("#"))
			.map((l) => stripInlineComment(l))
			.filter((l) => l.length > 0);
	}

	/**
	 * Renders a code block. Sliders (`a = 1 [slider: 0..5]`) get a panel above the plot;
	 * moving one redraws only the plot below it, so the slider keeps its drag.
	 */
	private renderGraphBlock(source: string, container: HTMLElement, sourcePath = "") {
		container.empty();
		const lines = this.blockLines(source);
		const values = this.sliderValues.get(container) ?? {};
		this.sliderValues.set(container, values);
		const seed = this.randomSeeds.get(container) ?? newSeed();
		this.randomSeeds.set(container, seed);

		let sliders: SliderDef[];
		try {
			sliders = this.findSliders(lines, seed);
		} catch {
			sliders = [];
		}
		if (sliders.length === 0) {
			this.renderPlot(lines, container, values, 0, seed);
			return;
		}

		const panel = container.createDiv({ cls: "qp-sliders" });
		if (this.settings.maxWidthPx > 0) {
			panel.setCssProps({ "--qp-max-width": `${this.settings.maxWidthPx}px` });
		}
		const host = container.createDiv();
		let pending = false;
		// Plots that take long to draw get draft frames (coarser images) while a slider moves,
		// and one full-quality frame when it has rested for a moment. The draft resolution
		// follows the measured cost of the images, so large or expensive images (a tall plot
		// from aspect: equal, zeta per pixel) still move smoothly.
		let slow = false;
		let draftScale = 0.5;
		let settle: number | null = null;
		const drafts = () => slow && this.settings.animationDrafts;
		const fit = (scale: number, rasterMs: number) =>
			Math.min(0.5, Math.max(MIN_DRAFT_SCALE, scale * Math.sqrt(DRAFT_RASTER_MS / rasterMs)));
		const draw = (draft: boolean) => {
			const t0 = performance.now();
			const rasterMs = this.renderPlot(lines, host, values, draft ? draftScale : 0, seed);
			if (!draft) {
				slow = performance.now() - t0 > SLOW_FRAME_MS;
				// Pixels grow with the square of the scale.
				if (rasterMs > 1) draftScale = fit(1, rasterMs);
			} else if (rasterMs > 1) {
				// Follow changes in cost along the sweep, smoothly.
				draftScale = Math.min(draftScale * 1.25, Math.max(draftScale * 0.75, fit(draftScale, rasterMs)));
			}
		};
		const redraw = () => {
			if (pending) return;
			pending = true;
			window.requestAnimationFrame(() => {
				pending = false;
				if (!host.isConnected) return;
				draw(drafts());
				if (!drafts()) return;
				if (settle !== null) window.clearTimeout(settle);
				settle = window.setTimeout(() => {
					settle = null;
					if (host.isConnected) draw(false);
				}, SETTLE_MS);
			});
		};
		for (const s of sliders) {
			const current = values[s.name];
			const value =
				current !== undefined && current >= s.min && current <= s.max ? current : s.value;
			values[s.name] = value;
			const row = panel.createDiv({ cls: "qp-slider" });
			row.createSpan({ cls: "qp-slider-name", text: `${s.name} =` });
			const input = row.createEl("input");
			input.type = "range";
			input.min = String(s.min);
			input.max = String(s.max);
			input.step = String(s.step);
			input.value = String(value);
			const readout = row.createSpan({
				cls: "qp-slider-value",
				text: formatSliderValue(value, s.step),
			});
			// Unsnapped position while playing, so small steps per frame add up.
			let pos = value;
			input.addEventListener("input", () => {
				const v = Number(input.value);
				pos = v;
				values[s.name] = v;
				readout.setText(formatSliderValue(v, s.step));
				redraw();
			});
			if (s.play) this.addPlayButton(row, input, s, () => pos, (v) => {
				pos = v;
				const snapped = Number(
					Math.min(s.max, Math.max(s.min, s.min + Math.round((v - s.min) / s.step) * s.step)).toFixed(10)
				);
				if (snapped === values[s.name]) return;
				values[s.name] = snapped;
				input.value = String(snapped);
				readout.setText(formatSliderValue(snapped, s.step));
				redraw();
			});
			if (s.play) this.addSaveButton(row, s, lines, values, sourcePath, seed);
		}
		draw(false);
	}

	/**
	 * ⤓ button next to ▶: saves one loop of the animation (the same sweep as the play
	 * button, other sliders at their current values) as a GIF or a video next to the note.
	 */
	private addSaveButton(
		row: HTMLElement,
		s: SliderDef,
		lines: string[],
		liveValues: Record<string, number>,
		sourcePath: string,
		seed: number
	) {
		const button = row.createEl("button", { cls: "qp-play qp-save", text: "⤓" });
		button.setAttribute("aria-label", `Save the animation of ${s.name} as GIF or video`);
		let busy = false;
		const run = async (kind: "gif" | "video") => {
			busy = true;
			button.disabled = true;
			let cancelled = false;
			// The notice shows our own element, so the cancel click needs no Notice internals.
			const status = createSpan({ text: "Plot MD: rendering the animation… (click to cancel)" });
			status.addEventListener("click", () => {
				cancelled = true;
			});
			const notice = new Notice(
				createFragment((f) => {
					f.appendChild(status);
				}),
				0
			);
			try {
				const fps = kind === "video" ? 30 : 20;
				const sweep = sweepValues(
					{ min: s.min, max: s.max, step: s.step, duration: s.duration ?? 5, bounce: s.bounce === true },
					fps
				);
				const frameValues = (i: number) => ({ ...liveValues, [s.name]: sweep[i] });
				// Frame size from the first frame: videos at 2× for sharp text, GIFs at 1× to stay small.
				const first = this.renderFrameSvg(lines, frameValues(0), seed);
				const scale = kind === "gif" ? 1 : 2;
				const even = (n: number) => 2 * Math.round(n / 2);
				const width = even(SVG_WIDTH * scale);
				const height = even(Number(first.getAttribute("height") ?? 320) * scale);
				const bg =
					getComputedStyle(document.body).getPropertyValue("--background-primary").trim() ||
					(this.isDarkTheme() ? "#1e1e1e" : "#ffffff");
				const source: FrameSource = {
					width,
					height,
					count: sweep.length,
					fps,
					draw: async (i, c) => {
						const svg = i === 0 ? first : this.renderFrameSvg(lines, frameValues(i), seed);
						const img = new Image();
						img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
							new XMLSerializer().serializeToString(this.exportableSvg(svg))
						)}`;
						await img.decode();
						c.fillStyle = bg;
						c.fillRect(0, 0, width, height);
						c.drawImage(img, 0, 0, width, height);
					},
					progress: (done, total) => {
						status.setText(`Plot MD: frame ${done} of ${total}… (click to cancel)`);
						return !cancelled;
					},
				};
				let bytes: ArrayBuffer;
				let ext: string;
				if (kind === "gif") {
					const gif = await encodeGif(source);
					bytes = gif.buffer.slice(gif.byteOffset, gif.byteOffset + gif.byteLength) as ArrayBuffer;
					ext = "gif";
				} else {
					const video = await encodeVideo(source);
					bytes = video.data;
					ext = video.ext;
				}
				const note = sourcePath ? sourcePath.split("/").pop()?.replace(/\.md$/i, "") || "plot" : "plot";
				const path = await this.app.fileManager.getAvailablePathForAttachment(
					`${note}-${s.name}.${ext}`,
					sourcePath
				);
				await this.app.vault.createBinary(path, bytes);
				notice.hide();
				new Notice(`Plot MD: saved ${path}`);
			} catch (err) {
				notice.hide();
				if (err instanceof ExportCancelled) new Notice("Plot MD: animation export cancelled");
				else new Notice(`Plot MD: could not save the animation (${(err as Error).message})`);
			} finally {
				busy = false;
				button.disabled = false;
			}
		};
		button.addEventListener("click", (evt) => {
			if (busy) return;
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle("Save as GIF")
					.setIcon("image")
					.onClick(() => void run("gif"))
			);
			menu.addItem((item) =>
				item
					.setTitle("Save as video (MP4 or WebM)")
					.setIcon("film")
					.onClick(() => void run("video"))
			);
			menu.showAtMouseEvent(evt);
		});
	}

	/** The plot's SVG for these slider values, rendered off-screen. */
	private renderFrameSvg(lines: string[], values: Record<string, number>, seed: number): SVGSVGElement {
		const host = createDiv();
		this.renderPlot(lines, host, values, 0, seed);
		const svg = host.querySelector("svg.qp-svg");
		if (!svg?.instanceOf(SVGSVGElement)) {
			throw new Error(host.querySelector(".qp-error")?.textContent || "the plot could not be drawn");
		}
		return svg;
	}

	/**
	 * ▶/⏸ button that sweeps a slider through its range in `duration` seconds, looping
	 * (or going back and forth with `bounce`). Stops when the block leaves the page.
	 */
	private addPlayButton(
		row: HTMLElement,
		input: HTMLInputElement,
		s: SliderDef,
		getPos: () => number,
		setPos: (v: number) => void
	) {
		const button = row.createEl("button", { cls: "qp-play", text: "▶" });
		button.setAttribute("aria-label", `Play ${s.name}`);
		let playing = false;
		let dir = 1;
		let last = 0;
		const span = s.max - s.min;
		const speed = span / (s.duration ?? 5); // units per second
		const stop = () => {
			playing = false;
			button.setText("▶");
			button.setAttribute("aria-label", `Play ${s.name}`);
		};
		const frame = (now: number) => {
			if (!playing) return;
			if (!input.isConnected) return stop();
			const dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			let v = getPos() + dir * speed * dt;
			if (v > s.max) {
				if (s.bounce) {
					v = 2 * s.max - v;
					dir = -1;
				} else v = s.min + (v - s.max);
			} else if (v < s.min) {
				if (s.bounce) {
					v = 2 * s.min - v;
					dir = 1;
				} else v = s.max - (s.min - v);
			}
			setPos(Math.min(s.max, Math.max(s.min, v)));
			window.requestAnimationFrame(frame);
		};
		button.addEventListener("click", () => {
			if (playing) return stop();
			playing = true;
			button.setText("\u23f8");
			button.setAttribute("aria-label", `Pause ${s.name}`);
			// Starting at the end of a looping sweep: begin again from the start.
			if (!s.bounce && getPos() >= s.max) setPos(s.min);
			last = performance.now();
			window.requestAnimationFrame(frame);
		});
	}

	/** Slider definitions in a block, in order. Bounds may use earlier parameters. */
	private findSliders(lines: string[], seed = 0): SliderDef[] {
		const expanded = this.expandBlockLets(lines).lines;
		const ctx = this.newContext(this.blockRandomFor(expanded, seed, {}).random);
		const out: SliderDef[] = [];
		for (const raw of expanded) {
			const p = parseParameterLine(raw);
			if (!p) continue;
			// A broken line is reported by renderPlot; the other sliders still appear.
			try {
				const evalNumber = (e: string) => Number(this.cx(e, ctx).evaluate());
				const value = evalNumber(p.expr);
				if (!Number.isFinite(value)) continue;
				ctx.scope[p.name] = value;
				const spec = parseSliderSpec(p.options, value, evalNumber);
				if (spec) {
					out.push({ ...spec, name: p.name, value: Math.min(spec.max, Math.max(spec.min, value)) });
				}
			} catch {
				continue;
			}
		}
		return out;
	}

	/** A context whose scope holds the block's random functions (seed 0 if none are given). */
	private newContext(random: BlockRandom = blockRandom(blockSeed(0), 0)): BlockContext {
		return { scope: { ...random }, defs: new Map(), key: "" };
	}

	/**
	 * The random functions of a frame (see random.ts): seeded from the block's `seed:` line,
	 * else from `seed` (one per block element), and the slider values. Also returns the
	 * `seed:` lines (not drawn), errors in them, and a cache key part for blocks that use
	 * random numbers ("" for the others, so their images stay cached when a note is reopened).
	 */
	private blockRandomFor(
		lines: string[],
		seed: number,
		sliderValues: Record<string, number>
	): { random: BlockRandom; key: string; seedLines: number[]; errors: Array<{ line: number; message: string }> } {
		let chosen = seed;
		const seedLines: number[] = [];
		const errors: Array<{ line: number; message: string }> = [];
		lines.forEach((line, idx) => {
			try {
				const v = parseSeedOption(line);
				if (v === null) return;
				seedLines.push(idx);
				chosen = v;
			} catch (err) {
				seedLines.push(idx);
				errors.push({ line: idx, message: (err as Error).message });
			}
		});
		const seed32 = blockSeed(chosen);
		const frame = frameSeed(seed32, sliderValues);
		const key = lines.some(usesRandom) ? `${seed32}:${frame}` : "";
		return { random: blockRandom(seed32, frame), key, seedLines, errors };
	}

	/**
	 * Expands `let` definitions (see lets.ts). Names already meaning something (mathjs
	 * functions and constants, the plugin's special functions, parameters) can't be redefined.
	 */
	private expandBlockLets(lines: string[]): LetExpansion {
		const params = new Set(lines.map((l) => parseParameterLine(l)?.name).filter((n): n is string => !!n));
		return expandLets(lines, {
			taken: (name) =>
				params.has(name)
					? "is a parameter of this block"
					: builtin(name) !== undefined
						? "is a built-in function or constant"
						: null,
			isFunction: (name) => typeof builtin(name) === "function",
		});
	}

	/**
	 * Draws the plot of a block into `host`, replacing what was there. `draft` > 0 draws a
	 * draft frame with images at that fraction of the full resolution (see draftRender).
	 * Returns the milliseconds spent computing raster images.
	 */
	private renderPlot(
		rawLines: string[],
		host: HTMLElement,
		sliderValues: Record<string, number>,
		draft = 0,
		seed = 0
	): number {
		this.draftRender = draft > 0;
		this.draftScale = draft > 0 ? draft : 1;
		this.rasterMs = 0;
		try {
			this.renderPlotNow(rawLines, host, sliderValues, seed);
		} finally {
			this.draftRender = false;
			this.draftScale = 1;
			this.blockResolution = null;
		}
		return this.rasterMs;
	}

	private renderPlotNow(rawLines: string[], host: HTMLElement, sliderValues: Record<string, number>, seed = 0) {
		const expansion = this.expandBlockLets(rawLines);
		const lines = expansion.lines;
		host.empty();
		const container = host;
		try {
			const isDark = this.isDarkTheme();

			const wrapper = container.createDiv({ cls: "qp-wrapper" });
			if (this.settings.maxWidthPx > 0) {
				wrapper.setCssProps({
					"--qp-max-width": `${this.settings.maxWidthPx}px`,
				});
			}

			const items: ParsedItem[] = [];
			const errors: string[] = [];
			let manualBounds: AxisBounds | null = null;
			let manualHeight: number | null = null;
			// Random numbers start afresh for each frame, from the seed and the slider values.
			const random = this.blockRandomFor(lines, seed, sliderValues);
			const ctx = this.newContext(random.random);
			ctx.lets = expansion.defs;
			// Lines whose lets could not be put in are reported once and not parsed further.
			const skip = new Set([...expansion.letLines, ...random.seedLines]);
			for (const e of [...expansion.errors, ...random.errors]) {
				errors.push(`Line ${e.line + 1} ("${rawLines[e.line]}"): ${e.message}`);
				skip.add(e.line);
			}

			// Parameters first, so functions may use parameters defined further down.
			const paramLines = new Set<number>();
			lines.forEach((line, idx) => {
				if (skip.has(idx)) return;
				const p = parseParameterLine(line);
				if (!p) return;
				paramLines.add(idx);
				try {
					const v =
						sliderValues[p.name] ?? Number(this.cx(p.expr, ctx).evaluate());
					if (!Number.isFinite(v)) throw new Error(`"${p.expr}" is not a number`);
					ctx.scope[p.name] = v;
				} catch (err) {
					errors.push(`Line ${idx + 1} ("${rawLines[idx]}"): ${(err as Error).message}`);
				}
			});
			ctx.key =
				JSON.stringify(Object.entries(ctx.scope).filter(([, v]) => typeof v === "number")) +
				random.key;

			// Definitions like a(n) = a(n - 1) + a(n - 2) and their initial values a(0) = 0: all of
			// them before the other lines, so lines anywhere in the block can use them.
			for (const idx of this.registerDefinitions(lines, rawLines, ctx, errors, (i) => skip.has(i) || paramLines.has(i))) {
				paramLines.add(idx);
			}

			const axes: AxisOptions = defaultAxisOptions();
			lines.forEach((line, idx) => {
				if (paramLines.has(idx) || skip.has(idx)) return;
				try {
					if (parseAxisOption(line, axes)) return;
				} catch (err) {
					errors.push(`Line ${idx + 1} ("${rawLines[idx]}"): ${(err as Error).message}`);
					return;
				}
				const heightMatch = line.match(/^height\s*:\s*(.+?)\s*(?:px)?$/i);
				if (heightMatch) {
					const h = Number(heightMatch[1]);
					if (Number.isFinite(h) && h >= MIN_GRAPH_HEIGHT && h <= MAX_GRAPH_HEIGHT) {
						manualHeight = Math.round(h);
					} else {
						errors.push(
							`Line ${idx + 1} ("${rawLines[idx]}"): height must be a number between ${MIN_GRAPH_HEIGHT} and ${MAX_GRAPH_HEIGHT}`
						);
					}
					return;
				}


				// range: [xMin, xMax, yMin, yMax]; the values may be expressions (-2pi, a + 1).
				const rangeMatch = line.match(/^range\s*:\s*(.*)$/i);
				if (rangeMatch) {
					try {
						const inner = rangeMatch[1].trim().match(/^\[(.*)\]$/);
						const parts = inner ? this.splitTopLevelArgs(inner[1]) : [];
						if (parts.length !== 4) throw new Error("use range: [xMin, xMax, yMin, yMax]");
						const vals = parts.map((v) => this.num(v, ctx, "range value"));
						if (!(vals[0] < vals[1] && vals[2] < vals[3])) {
							throw new Error("range: [xMin, xMax, yMin, yMax] needs xMin < xMax and yMin < yMax");
						}
						manualBounds = { xMin: vals[0], xMax: vals[1], yMin: vals[2], yMax: vals[3] };
					} catch (err) {
						errors.push(`Line ${idx + 1} ("${rawLines[idx]}"): ${(err as Error).message}`);
					}
					return;
				}

				try {
					for (const item of this.parseLineOrSeq(line, idx, isDark, ctx, rawLines[idx], { left: MAX_SEQ_OBJECTS })) {
						item.ctxKey = ctx.key;
						items.push(item);
					}
				} catch (err) {
					errors.push(`Line ${idx + 1} ("${rawLines[idx]}"): ${(err as Error).message}`);
				}
			});

			// Values in the title and axis names (\val{...}), now that all definitions are known.
			for (const [key, word] of [["title", "title"], ["xLabel", "xlabel"], ["yLabel", "ylabel"]] as const) {
				const text = axes[key];
				if (!text?.includes("\\val")) continue;
				try {
					axes[key] = this.fillLabelValues(text, ctx);
				} catch (err) {
					let idx = lines.length - 1;
					while (idx > 0 && !new RegExp(`^${word}\\s*:`, "i").test(lines[idx])) idx--;
					errors.push(`Line ${idx + 1} ("${rawLines[idx]}"): ${(err as Error).message}`);
				}
			}

			// Complex mode: the first f(z) line is drawn as a domain-colored image.
			// Further f(z) lines are reported instead of being silently dropped.
			const complexItems = items.filter((it) => it.kind === "complex");
			const complexItem = complexItems[0] ?? null;
			for (const extra of complexItems.slice(1)) {
				errors.push(
					`"${extra.writtenLabel ?? extra.rawLabel}": only one complex function f(z) can be drawn per block; use a separate block.`
				);
			}
			const drawnItems = complexItem
				? items.filter((it) => it.kind !== "complex" || it === complexItem)
				: items;

			let bounds: AxisBounds;
			let layout: Layout;
			const fixedHeight: number | null = manualHeight;
			if (complexItem && fixedHeight !== null) {
				layout = layoutForPlotHeight(fixedHeight - PLOT_TOP - LAYOUT_BOTTOM_MARGIN);
				if (manualBounds) {
					// Both given: the user's range wins, axis scales may differ.
					bounds = manualBounds;
				} else {
					// Only height given: keep equal scales by growing the imaginary range around 0.
					const xSpan = COMPLEX_DEFAULT_BOUNDS.xMax - COMPLEX_DEFAULT_BOUNDS.xMin;
					const halfY = (xSpan * layout.plotHeight) / PLOT_WIDTH / 2;
					bounds = { ...COMPLEX_DEFAULT_BOUNDS, yMin: -halfY, yMax: halfY };
				}
			} else if (complexItem) {
				bounds = manualBounds ?? { ...COMPLEX_DEFAULT_BOUNDS };
				layout = layoutForPlotHeight(
					equalAspectPlotHeight(
						PLOT_WIDTH,
						bounds.xMax - bounds.xMin,
						bounds.yMax - bounds.yMin,
						COMPLEX_MIN_PLOT_HEIGHT,
						COMPLEX_MAX_PLOT_HEIGHT
					)
				);
			} else if (items.some((it) => it.kind === "cgrid")) {
				// Conformal grids live in the w-plane: fit the image and keep both axes at the same scale.
				bounds = manualBounds ?? this.computeGridBounds(items);
				layout =
					fixedHeight !== null
						? layoutForPlotHeight(fixedHeight - PLOT_TOP - LAYOUT_BOTTOM_MARGIN)
						: layoutForPlotHeight(
								equalAspectPlotHeight(
									PLOT_WIDTH,
									bounds.xMax - bounds.xMin,
									bounds.yMax - bounds.yMin,
									COMPLEX_MIN_PLOT_HEIGHT,
									COMPLEX_MAX_PLOT_HEIGHT
								)
							);
				layout = { ...layout, forceYTicks: true, imaginaryTicks: true };
			} else {
				// Log axes: only for kinds drawn curve by curve, not for grids and rasters.
				if (axes.logX || axes.logY) {
					const unsupported = drawnItems.find(
						(it) =>
							["implicit", "inequality", "contour", "heatmap", "vfield", "phase"].includes(it.kind) ||
							(it.kind === "ode" && it.odeField)
					);
					const m = manualBounds as AxisBounds | null;
					if (unsupported) {
						errors.push(`log axes can't be combined with "${unsupported.writtenLabel ?? unsupported.rawLabel}"; drawing with linear axes`);
						axes.logX = axes.logY = false;
					} else if (m && ((axes.logX && m.xMin <= 0) || (axes.logY && m.yMin <= 0))) {
						errors.push("a log axis needs a range with positive bounds, e.g. range: [0.1, 100, 0.01, 1000]");
						axes.logX = axes.logY = false;
					}
					if (axes.equalAspect && (axes.logX || axes.logY)) {
						errors.push("aspect: equal can't be combined with log axes");
						axes.equalAspect = false;
					}
				}
				bounds =
					axes.logX || axes.logY
						? this.computeLogBounds(items, manualBounds, axes)
						: manualBounds ?? this.computeAxisBounds(items);
				layout =
					fixedHeight !== null
						? {
								...layoutForPlotHeight(fixedHeight - PLOT_TOP - LAYOUT_BOTTOM_MARGIN),
								forceYTicks: true,
							}
						: DEFAULT_LAYOUT;
				if (axes.equalAspect) {
					const fit = fitEqualAspect(
						bounds,
						PLOT_WIDTH,
						COMPLEX_MIN_PLOT_HEIGHT,
						COMPLEX_MAX_PLOT_HEIGHT,
						fixedHeight !== null ? fixedHeight - PLOT_TOP - LAYOUT_BOTTOM_MARGIN : null
					);
					bounds = fit.window;
					layout = { ...layoutForPlotHeight(fit.plotHeight), forceYTicks: true };
				}
			}

			if (axes.title) {
				const title = wrapper.createDiv({ cls: "qp-title" });
				this.fillMathText(title, axes.title);
			}
			this.blockResolution = axes.resolution ?? null;
			const svg = this.buildSvgElement(drawnItems, bounds, isDark, layout, complexItem, axes);
			wrapper.appendChild(svg);

			const toolbar = wrapper.createDiv({ cls: "qp-toolbar" });
			let coordBadge: HTMLSpanElement | null = null;
			if (this.settings.showHoverCoords) {
				coordBadge = toolbar.createSpan({ cls: "qp-coords", text: "(0.00, 0.00)" });
			}

			if (this.settings.showExportButtons) {
				const svgBtn = toolbar.createEl("button", { cls: "qp-copy-btn", text: "Copy SVG" });
				svgBtn.addEventListener("click", () => {
					void this.copySvg(svg);
				});
				const pngBtn = toolbar.createEl("button", { cls: "qp-copy-btn", text: "Copy PNG" });
				pngBtn.addEventListener("click", () => {
					void this.copyPng(svg, layout.svgHeight, isDark);
				});
			}

			// Scalar field for the hover readout (heatmap or contour), and vector fields.
			const scalarItem = drawnItems.find((it) => it.kind === "heatmap" || it.kind === "contour");
			const vectorItem = drawnItems.find((it) => it.kind === "vfield" || it.kind === "phase");

			if (coordBadge) {
				const badge = coordBadge;
				svg.addEventListener("mousemove", (e: MouseEvent) => {
					const rect = svg.getBoundingClientRect();
					if (rect.width === 0 || rect.height === 0) return;
					const svgX = ((e.clientX - rect.left) / rect.width) * SVG_WIDTH;
					const svgY = ((e.clientY - rect.top) / rect.height) * layout.svgHeight;
					const fx = (svgX - PLOT_LEFT) / PLOT_WIDTH;
					const fy = (svgY - PLOT_TOP) / layout.plotHeight;
					const mathX = axes.logX
						? bounds.xMin * Math.pow(bounds.xMax / bounds.xMin, fx)
						: bounds.xMin + fx * (bounds.xMax - bounds.xMin);
					const mathY = axes.logY
						? bounds.yMax * Math.pow(bounds.yMin / bounds.yMax, fy)
						: bounds.yMax - fy * (bounds.yMax - bounds.yMin);
					if (complexItem?.fn) {
						const w = this.safeEvalComplex(complexItem.fn, mathX, mathY);
						const wText = w ? formatComplex(w.re, w.im) : "undefined";
						badge.setText(`z = ${formatComplex(mathX, mathY)}   f(z) = ${wText}`);
					} else {
						// Values of the ODE solutions under the cursor, e.g. "y ≈ 0.37" or "y ≈ 0.37, 1.20".
						const odeValues: string[] = [];
						for (const it of drawnItems) {
							for (const c of it.odeCurves ?? []) {
								const v = interpolateCurve(c, mathX);
								if (v !== null && Math.abs(v) < 1e6) odeValues.push(v.toFixed(3));
							}
						}
						const shown = odeValues.slice(0, 4).join(", ") + (odeValues.length > 4 ? ", …" : "");
						let extra = odeValues.length ? `   y(${mathX.toFixed(2)}) ≈ ${shown}` : "";
						if (scalarItem?.fn) {
							const v = this.safeEval(scalarItem.fn, { x: mathX, y: mathY });
							extra += `   f = ${v === null ? "undefined" : this.formatValue(v)}`;
						} else if (vectorItem?.fn && vectorItem.fn2) {
							const p = this.safeEval(vectorItem.fn, { x: mathX, y: mathY });
							const q = this.safeEval(vectorItem.fn2, { x: mathX, y: mathY });
							if (p !== null && q !== null) {
								extra += `   F = (${this.formatValue(p)}, ${this.formatValue(q)})`;
							}
						}
						const coord = (v: number, log: boolean) => (log ? this.formatValue(v) : v.toFixed(2));
						const pos = layout.imaginaryTicks
							? `w = ${formatComplex(mathX, mathY)}`
							: `(${coord(mathX, axes.logX)}, ${coord(mathY, axes.logY)})`;
						badge.setText(pos + extra);
					}
				});
			}

			const legendItems = drawnItems.filter((it) => it.kind !== "text" && (!it.inSeq || it.seqLegend !== undefined));
			if (this.settings.showLegend && legendItems.length > 0) {
				const legend = wrapper.createDiv({ cls: "qp-legend" });
				for (const item of legendItems) {
					const entry = legend.createSpan({ cls: "qp-legend-item" });
					const swatchCls =
						item.kind === "area"
							? "qp-legend-swatch is-area"
							: item.kind === "complex"
								? "qp-legend-swatch is-complex"
								: "qp-legend-swatch";
					const swatch = entry.createSpan({ cls: swatchCls });
					swatch.setCssProps({
						"--qp-swatch-color": item.color,
					});
					this.fillMathText(entry.createSpan(), item.seqLegend ?? (item.label || item.writtenLabel || item.rawLabel));
				}
			}

			if (errors.length > 0) {
				const errBox = wrapper.createDiv({ cls: "qp-error" });
				errBox.setText(errors.join("\n"));
			}
			if (this.mathRendered) {
				this.mathRendered = false;
				void finishRenderMath();
			}
		} catch (fatal) {
			const errBox = container.createDiv({ cls: "qp-error" });
			errBox.setText(`Plot MD render error: ${(fatal as Error).message}`);
			console.error("[Plot MD]", fatal);
		}
	}

	/**
	 * A line, or for `seq(object, n: a..b) [modifiers]` the object once for each n: n is put
	 * into the object's formulas as a number, and is a parameter while its modifiers and
	 * labels are read (\val{n}). Objects for which the line fails (1/n at n = 0) are left
	 * out; the line fails only if all of them do. `budget` caps the objects of nested seqs.
	 */
	private parseLineOrSeq(
		line: string,
		index: number,
		isDark: boolean,
		ctx: BlockContext,
		written: string,
		budget: { left: number }
	): ParsedItem[] {
		const split = (l: string) => {
			const m = l.match(/^(.*?)(\s*\[[^\]]*\])?\s*$/);
			return { body: (m?.[1] ?? l).trim(), tail: m?.[2] ?? "" };
		};
		const { body, tail } = split(line);
		const seq = parseSeqCall(body);
		if (!seq) return [this.parseLine(line, index, isDark, ctx, written)];
		const name = seq.index;
		if (typeof ctx.scope[name] === "function" || ctx.defs.has(name)) {
			throw new Error(`${name} is a function of this block; use another name for the index of seq`);
		}
		const from = this.num(seq.from, ctx, "start of the sequence");
		const to = this.num(seq.to, ctx, "end of the sequence");
		const count = seriesCount(from, to);
		if (count < 0) throw new Error("the bounds of seq must be numbers");
		if (count > budget.left) throw new Error(`seq draws at most ${MAX_SEQ_OBJECTS} objects`);
		budget.left -= count;
		let writtenSeq: ReturnType<typeof parseSeqCall> = null;
		try {
			writtenSeq = parseSeqCall(split(written).body);
		} catch {
			// the expanded line's object is shown instead
		}
		const isFunction = (n: string) => typeof builtin(n) === "function" || typeof ctx.scope[n] === "function";
		const put = (text: string, v: number) =>
			substitute(text, new Map([[name, { name, params: null, body: String(v), line: -1 }]]), isFunction);
		// The legend shows the line once: its label if that has no values that change, else the line.
		const labelTemplate = tail.match(/(['"])(.*?)\1/)?.[2];
		const legend = labelTemplate && !labelTemplate.includes("\\val") ? labelTemplate : split(written).body;

		const had = Object.prototype.hasOwnProperty.call(ctx.scope, name);
		const previous = ctx.scope[name];
		const out: ParsedItem[] = [];
		let firstError: unknown = null;
		try {
			for (let i = 0; i < count; i++) {
				const v = from + i;
				ctx.scope[name] = v;
				try {
					const object = put(seq.args[0], v);
					// Shown in labels: sin(2 x) and x^3 rather than sin((2) x) and x^(3).
					const objectWritten = (writtenSeq ? put(writtenSeq.args[0], v) : object).replace(
						/(^|[^A-Za-z0-9_.)])\((\d+(?:\.\d+)?)\)(?![\d.(A-Za-z_])/g,
						"$1$2"
					);
					const items = this.parseLineOrSeq(object + tail, index, isDark, ctx, objectWritten + tail, budget);
					out.push(...items);
				} catch (err) {
					firstError ??= err;
				}
			}
		} finally {
			if (had) ctx.scope[name] = previous;
			else delete ctx.scope[name];
		}
		if (out.length === 0 && firstError) {
			throw new Error(`${name} = ${this.formatValue(from)}: ${(firstError as Error).message}`);
		}
		for (const item of out) {
			item.inSeq = true;
			item.seqLegend = undefined;
		}
		if (out[0]) out[0].seqLegend = legend;
		return out;
	}

	private parseLine(line: string, index: number, isDark: boolean, ctx: BlockContext, written = line): ParsedItem {
		const match = line.match(/^(.*?)(?:\s*\[([^\]]+)\])?\s*$/);
		const sourceBody = (match?.[1] ?? line).trim();
		// The line as written, before let expansion: what labels and legends show.
		const writtenBody = (written.match(/^(.*?)(?:\s*\[([^\]]+)\])?\s*$/)?.[1] ?? written).trim();
		let bracketContent = match?.[2] ?? "";

		let explicitColor: string | undefined = undefined;
		let lineStyle: LineStyle = this.settings.defaultLineStyle;
		let lineStyleExplicit = false;
		let paramRange: [number, number] = [0, 2 * Math.PI];
		let label: string | undefined = undefined;
		let autoLabelRequested = false;
		let labelAtX: number | undefined = undefined;
		let complexStyle: ComplexStyle = this.settings.complexStyle;
		let fieldRequested = false;
		let unitArrows = false;
		let riemannRule: RiemannRule = "mid";
		let showCoords = true;
		// Heatmap coloring: [magma], [reverse], [colors: blue..white..red], [range: -1..1].
		let heatStops: RGB[] = COLORMAPS[this.settings.heatmapColormap] ?? COLORMAPS.viridis;
		let heatReverse = false;
		let heatLo: number | undefined;
		let heatHi: number | undefined;
		let heatFull = false;
		let labelAt: { x: number; y: number } | undefined;
		const sides: LabelSides = { h: null, v: null };

		if (bracketContent) {
			const quoteMatch = bracketContent.match(/(['"])(.*?)\1/);
			if (quoteMatch) {
				label = quoteMatch[2];
				bracketContent = bracketContent.replace(quoteMatch[0], "");
			}

			// Commas inside parentheses (at: (2, 1), rgb(255, 0, 0)) don't separate modifiers.
			const tokens = this.splitTopLevelArgs(bracketContent).filter(Boolean);

			for (const token of tokens) {
				const lower = token.toLowerCase();
				// Sides of a placed label; left and right are also Riemann rules.
				if (SIDE_WORDS.has(lower)) addSide(sides, lower);
				const tRangeMatch = lower.match(/^(?:t|θ|theta)\s*:\s*(.+)\.\.(.+)$/);
				const atMatch = lower.match(/^at\s*:\s*(.+)$/);
				const colorsMatch = token.match(/^(?:colors|colours|colormap|cmap)\s*:\s*(.+)$/i);
				const rangeMatch = token.match(/^range\s*:\s*(.+)$/i);

				if (colorsMatch) {
					heatStops = this.parseColormap(colorsMatch[1], isDark);
				} else if (rangeMatch) {
					const spec = rangeMatch[1].trim();
					if (/^full$/i.test(spec)) heatFull = true;
					else if (!/^auto$/i.test(spec)) {
						const ends = spec.match(/^(.+?)\.\.(.+)$/);
						if (!ends) throw new Error("use range: lo..hi, range: full or range: auto");
						const end = (s: string, what: string) =>
							/^\s*auto\s*$/i.test(s) ? undefined : this.num(s.trim(), ctx, what);
						heatLo = end(ends[1], "lower end of the color range");
						heatHi = end(ends[2], "upper end of the color range");
						if (heatLo !== undefined && heatHi !== undefined && !(heatLo < heatHi)) {
							throw new Error("range: lo..hi needs lo < hi");
						}
					}
				} else if (isColormapName(lower)) {
					heatStops = COLORMAPS[lower];
				} else if (lower === "reverse" || lower === "reversed") {
					heatReverse = true;
				} else if (tRangeMatch) {
					const t0 = this.num(tRangeMatch[1], ctx, "start of the range");
					const t1 = this.num(tRangeMatch[2], ctx, "end of the range");
					if (t0 < t1) {
						paramRange = [t0, t1];
					}
				} else if (atMatch) {
					const spec = token.replace(/^at\s*:\s*/i, "");
					const pair = spec.match(/^\((.*)\)$/);
					const coords = pair ? this.splitTopLevelArgs(pair[1]) : [];
					if (pair && coords.length !== 2) throw new Error("use at: (x, y) or at: x");
					if (pair) {
						// at: (x, y): the label goes exactly there (left out while not a finite point).
						const px = Number(this.cx(coords[0], ctx).evaluate());
						const py = Number(this.cx(coords[1], ctx).evaluate());
						if (Number.isFinite(px) && Number.isFinite(py)) labelAt = { x: px, y: py };
						autoLabelRequested = true;
					} else {
						const ax = Number(this.cx(spec, ctx).evaluate());
						if (Number.isFinite(ax)) {
							labelAtX = ax;
							autoLabelRequested = true;
						}
					}
				} else if (lower === "label") {
					autoLabelRequested = true;
				} else if (lower === "nolabel" || lower === "nolabels") {
					showCoords = false;
				} else if (lower === "field") {
					fieldRequested = true;
				} else if (lower === "unit") {
					unitArrows = true;
				} else if (RIEMANN_RULES.has(lower)) {
					riemannRule = lower as RiemannRule;
				} else if (LINE_STYLES.has(lower)) {
					lineStyle = lower as LineStyle;
					lineStyleExplicit = true;
				} else if (COMPLEX_STYLES.has(lower)) {
					complexStyle = lower as ComplexStyle;
				} else if (
					NAMED_COLORS_DARK[lower] ||
					NAMED_COLORS_LIGHT[lower] ||
					/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(token) ||
					lower.startsWith("rgb") ||
					lower.startsWith("hsl")
				) {
					explicitColor = token;
				}
			}
		}

		if (label === undefined && autoLabelRequested) {
			label = writtenBody;
		} else if (label !== undefined) {
			label = this.fillLabelValues(label, ctx);
		}

		const color = this.resolveColor(explicitColor, index, isDark);
		const base: Omit<ParsedItem, "kind"> = {
			rawLabel: sourceBody,
			writtenLabel: writtenBody,
			color,
			lineStyle,
			lineStyleExplicit,
			explicitColor,
			colorIndex: index,
			label,
			labelAtX,
			labelAt,
			labelSides: sides.h || sides.v ? sides : undefined,
		};

		// --- text(x, y, "label"): before piecewise parts, since the text may hold braces ---
		const textCall = ctx.defs.has("text") ? null : parseTextCall(sourceBody);
		if (textCall) {
			// The text as written (lets are not put into it).
			let written = textCall;
			try {
				written = parseTextCall(writtenBody) ?? textCall;
			} catch {
				// keep the expanded line's text
			}
			const pos = (expr: string, what: string) => this.num(this.expandPiecewise(expr, ctx).body, ctx, what);
			return {
				...base,
				kind: "text",
				label: this.fillLabelValues(written.text, ctx),
				labelAt: { x: pos(textCall.x, "x position of the text"), y: pos(textCall.y, "y position of the text") },
			};
		}

		// Piecewise parts {cond: expr, ...} become helper calls, so the rest of the parser
		// never sees their <, <= and colons.
		const piecewise = this.expandPiecewise(sourceBody, ctx);
		const rawBody = piecewise.body;

		// --- Differential equations and planar systems -------------------------------------
		if (isOdeLine(rawBody)) {
			return this.parseOdeItem(rawBody, fieldRequested, base, ctx);
		}
		if (isPhaseLine(rawBody)) {
			return this.parsePhaseItem(rawBody, fieldRequested, base, ctx);
		}

		// --- d/dx(...), d^2/dx^2(...) ------------------------------------------------------------
		const ddx = rawBody.match(/^d\s*(\^?\s*2)?\s*\/\s*dx\s*(\^?\s*2)?\s*(\(.*\))$/i);
		if (ddx) {
			const inner = this.wholeCall(`f${ddx[3]}`);
			if (!inner) throw new Error("write d/dx(expression)");
			const order: 1 | 2 = ddx[1] || ddx[2] ? 2 : 1;
			const fn = this.derivativeFunction(inner.args, order, ctx);
			fn.evaluate({ x: 0.37 }); // surface unknown symbols
			return { ...base, kind: "function", fn };
		}

		// --- Named calls: area, tangent, taylor, riemann, field, contour, heatmap, grid ----------
		const call = this.wholeCall(rawBody);
		const callName = call?.name.toLowerCase();
		if (call && callName === "area") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length === 3) {
				const fn = this.cx(this.asFunctionOfX(args[0], ctx), ctx);
				const a = this.num(args[1], ctx, "integration bound");
				const b = this.num(args[2], ctx, "integration bound");
				return { ...base, kind: "area", fn, areaRange: [Math.min(a, b), Math.max(a, b)] };
			} else if (args.length === 4) {
				const fn = this.cx(this.asFunctionOfX(args[0], ctx), ctx);
				const fn2 = this.cx(this.asFunctionOfX(args[1], ctx), ctx);
				const a = this.num(args[2], ctx, "bound");
				const b = this.num(args[3], ctx, "bound");
				return { ...base, kind: "area", fn, fn2, areaRange: [Math.min(a, b), Math.max(a, b)] };
			}
			throw new Error("Use area(f(x), a, b) or area(f(x), g(x), a, b)");
		}
		if (call && callName === "tangent") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length !== 2) throw new Error("Use tangent(f(x), a)");
			const expr = this.asFunctionOfX(args[0], ctx);
			const a = this.num(args[1], ctx, "point");
			const f = this.cx(expr, ctx);
			const f0 = Number(f.evaluate({ x: a }));
			if (!Number.isFinite(f0)) throw new Error(`the function is not defined at x = ${a}`);
			const m = Number(this.derivativeFunction(expr, 1, ctx).evaluate({ x: a }));
			if (!Number.isFinite(m)) throw new Error(`the function is not differentiable at x = ${a}`);
			return {
				...base,
				kind: "function",
				fn: this.jsFunction((x) => f0 + m * (x - a)),
				markers: [{ x: a, y: f0 }],
			};
		}
		if (call && callName === "integral") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length < 2 || args.length > 3) throw new Error("Use integral(f(x), a) or integral(f(x), a, b)");
			const fn = this.cx(this.asFunctionOfX(args[0], ctx), ctx);
			fn.evaluate({ x: 0.37 });
			const f = (x: number) => this.safeEval(fn, { x }) ?? NaN;
			const a = this.num(args[1], ctx, "lower bound");
			if (args.length === 2) {
				// F(x) = ∫_a^x f, with a dot at (a, 0).
				return {
					...base,
					kind: "function",
					fn: this.jsFunction(makeAntiderivative(f, a)),
					markers: [{ x: a, y: 0 }],
				};
			}
			const b = this.num(args[2], ctx, "upper bound");
			const value = makeAntiderivative(f, a, Math.abs(b - a) / 4000 || 1)(b);
			return {
				...base,
				kind: "area",
				fn,
				areaRange: [Math.min(a, b), Math.max(a, b)],
				label: label ?? `∫ ≈ ${Number.isFinite(value) ? this.formatValue(value) : "undefined"}`,
			};
		}
		if (call && ["roots", "zeros", "extrema", "inflections", "intersect"].includes(callName ?? "")) {
			const args = this.splitTopLevelArgs(call.args);
			const wanted = callName === "intersect" ? 2 : 1;
			if (args.length !== wanted) {
				throw new Error(callName === "intersect" ? "Use intersect(f(x), g(x))" : `Use ${callName}(f(x))`);
			}
			const expr = this.asFunctionOfX(args[0], ctx);
			const fn = this.cx(expr, ctx);
			fn.evaluate({ x: 0.37 });
			const f = (x: number) => this.safeEval(fn, { x }) ?? NaN;
			let markFinder: (lo: number, hi: number) => MarkedPoint[];
			if (callName === "roots" || callName === "zeros") {
				markFinder = (lo, hi) =>
					findRoots(f, lo, hi, { touching: true }).map((x) => ({ x, y: 0, kind: "root" }));
			} else if (callName === "intersect") {
				const gn = this.cx(this.asFunctionOfX(args[1], ctx), ctx);
				gn.evaluate({ x: 0.37 });
				const g = (x: number) => this.safeEval(gn, { x }) ?? NaN;
				const diff = (x: number) => f(x) - g(x);
				markFinder = (lo, hi) =>
					findRoots(diff, lo, hi, { touching: true })
						.filter((x) => continuousAt(f, x, hi - lo) && continuousAt(g, x, hi - lo))
						.map((x) => ({ x, y: f(x), kind: "intersection" }));
			} else {
				const order: 1 | 2 = callName === "extrema" ? 1 : 2;
				const dn = this.derivativeFunction(expr, order, ctx);
				const d = (x: number) => this.safeEval(dn, { x }) ?? NaN;
				markFinder = (lo, hi) =>
					order === 1 ? findExtrema(f, d, lo, hi) : findInflections(f, d, lo, hi);
			}
			return { ...base, kind: "marks", fn, markFinder, showCoords };
		}
		if (call && callName === "taylor") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length < 2 || args.length > 3) throw new Error("Use taylor(f(x), a, n)");
			const expr = this.asFunctionOfX(args[0], ctx);
			const a = this.num(args[1], ctx, "expansion point");
			const n = args.length === 3 ? this.num(args[2], ctx, "degree") : 3;
			if (!Number.isInteger(n) || n < 0 || n > 40) throw new Error("the degree must be a whole number from 0 to 40");
			const coeffs = this.taylorOf(expr, a, n, ctx);
			return {
				...base,
				kind: "function",
				fn: this.jsFunction((x) => evalPolynomial(coeffs, a, x)),
				markers: [{ x: a, y: coeffs[0] }],
			};
		}
		if (call && callName === "riemann") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length < 3 || args.length > 4) throw new Error("Use riemann(f(x), a, b, n)");
			const fn = this.cx(this.asFunctionOfX(args[0], ctx), ctx);
			const a = this.num(args[1], ctx, "start");
			const b = this.num(args[2], ctx, "end");
			const n = args.length === 4 ? this.num(args[3], ctx, "number of pieces") : 10;
			if (!(a < b)) throw new Error("the interval must have a < b");
			if (!Number.isInteger(n) || n < 1 || n > 2000) throw new Error("n must be a whole number from 1 to 2000");
			const { sum, pieces } = riemannSum((x) => this.safeEval(fn, { x }) ?? NaN, a, b, n, riemannRule);
			const ruleName = riemannRule === "mid" ? "midpoint" : riemannRule;
			return {
				...base,
				label: label ?? `${ruleName} sum ≈ ${Number.isFinite(sum) ? this.formatValue(sum) : "undefined"}`,
				kind: "riemann",
				fn,
				areaRange: [a, b],
				riemannRule,
				riemannN: n,
				riemannSum: sum,
				riemannPieces: pieces,
			};
		}
		if (call && callName === "field") {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length !== 2) throw new Error("Use field(P(x, y), Q(x, y))");
			const fn = this.cx(args[0], ctx);
			const fn2 = this.cx(args[1], ctx);
			fn.evaluate({ x: 0.31, y: 0.47 });
			fn2.evaluate({ x: 0.31, y: 0.47 });
			return { ...base, kind: "vfield", fn, fn2, unitArrows };
		}
		if (call && (callName === "contour" || callName === "heatmap")) {
			const args = this.splitTopLevelArgs(call.args);
			if (args.length < 1) throw new Error(`Use ${callName}(f(x, y))`);
			const fn = this.cx(args[0], ctx);
			fn.evaluate({ x: 0.31, y: 0.47 });
			if (callName === "heatmap") {
				if (args.length > 1) throw new Error("Use heatmap(f(x, y))");
				const heat: HeatColoring = {
					stops: heatReverse ? [...heatStops].reverse() : heatStops,
					lo: heatLo,
					hi: heatHi,
					full: heatFull,
				};
				return { ...base, kind: "heatmap", fn, heat };
			}
			const levels = args.slice(1).map((l) => this.num(l, ctx, "contour level"));
			return { ...base, kind: "contour", fn, levels: levels.length ? levels : undefined };
		}
		if (call && callName === "grid") {
			const args = this.splitTopLevelArgs(call.args);
			if (![1, 5, 6].includes(args.length)) {
				throw new Error("Use grid(f(z)) or grid(f(z), xMin, xMax, yMin, yMax, lines)");
			}
			const fn = this.cx(args[0], ctx);
			fn.evaluate({ z: complex(0.37, 0.61) });
			let source: AxisBounds = { xMin: -1, xMax: 1, yMin: -1, yMax: 1 };
			if (args.length >= 5) {
				const [x0, x1, y0, y1] = args.slice(1, 5).map((s) => this.num(s, ctx, "grid bound"));
				if (!(x0 < x1 && y0 < y1)) throw new Error("grid bounds must satisfy xMin < xMax and yMin < yMax");
				source = { xMin: x0, xMax: x1, yMin: y0, yMax: y1 };
			}
			const lines = args.length === 6 ? this.num(args[5], ctx, "number of lines") : 10;
			if (!Number.isInteger(lines) || lines < 1 || lines > 60) throw new Error("lines must be a whole number from 1 to 60");
			return {
				...base,
				kind: "cgrid",
				fn,
				gridSource: source,
				gridLines: lines,
				secondColor: this.resolveColor(undefined, index + 1, isDark),
			};
		}

		// --- Polar curves r = f(θ) ---------------------------------------------------------------
		const polar = rawBody.match(/^r\s*(?:\(\s*(?:θ|theta|t)\s*\))?\s*=\s*(.+)$/i);
		if (polar) {
			const rf = this.cx(polar[1].replace(/θ|\btheta\b/gi, "t"), ctx);
			const radius = (s?: Record<string, unknown>) => Number(rf.evaluate(s));
			const paramX = this.jsScopeFunction((s) => radius(s) * Math.cos(Number(s.t)));
			const paramY = this.jsScopeFunction((s) => radius(s) * Math.sin(Number(s.t)));
			paramX.evaluate({ t: paramRange[0] });
			return { ...base, kind: "parametric", paramX, paramY, paramRange };
		}

		// --- Points and parametric curves ------------------------------------------------------
		const pairMatch = rawBody.match(/^\((.+)\)$/);
		if (pairMatch) {
			const args = this.splitTopLevelArgs(pairMatch[1]);
			if (args.length === 2) {
				const hasParamT = /(?:^|[^a-zA-Z])t(?![a-zA-Z])/.test(args[0]) || /(?:^|[^a-zA-Z])t(?![a-zA-Z])/.test(args[1]);
				if (hasParamT) {
					const paramX = this.cx(args[0], ctx);
					const paramY = this.cx(args[1], ctx);
					paramX.evaluate({ t: paramRange[0] });
					paramY.evaluate({ t: paramRange[0] });
					return { ...base, kind: "parametric", paramX, paramY, paramRange };
				} else {
					const px = Number(this.cx(args[0], ctx).evaluate());
					const py = Number(this.cx(args[1], ctx).evaluate());
					if (!Number.isFinite(px) || !Number.isFinite(py)) {
						throw new Error("Invalid point coordinates");
					}
					return { ...base, kind: "point", point: { x: px, y: py } };
				}
			}
		}

		// --- Inequalities: shaded regions ---------------------------------------------------------
		// A conditional `c ? a : b` is a formula whose condition happens to compare things.
		const rel = rawBody.includes("?") ? null : this.splitRelation(rawBody);
		if (rel) {
			const fn = this.cx(`(${rel.lhs}) - (${rel.rhs})`, ctx);
			fn.evaluate({ x: 0.31, y: 0.47 });
			const strict = rel.op === "<" || rel.op === ">";
			return {
				...base,
				kind: "inequality",
				fn,
				relation: rel.op,
				lineStyle: lineStyleExplicit ? lineStyle : strict ? "dashed" : "solid",
			};
		}

		// --- Equations ---------------------------------------------------------------------------
		const eqParts = this.splitAtEquals(rawBody);
		let bodyExpr = rawBody;
		if (eqParts.length === 2) {
			const lhs = eqParts[0].trim();
			const rhs = eqParts[1].trim();
			const rhsHasY = USES_Y.test(rhs);
			const def = lhs.match(/^([A-Za-z][A-Za-z0-9_]*)\s*\(\s*([xz])\s*\)$/);
			if (/^x$/i.test(lhs) && !rhsHasY) {
				const vx = this.num(rhs, ctx, "vertical line value");
				return { ...base, kind: "vline", vlineX: vx };
			} else if (def && !rhsHasY) {
				this.registerFunction(def[1], def[2], rhs, ctx);
				bodyExpr = rhs;
			} else if ((lhs === "y" || lhs === "w") && !rhsHasY) {
				bodyExpr = rhs;
			} else {
				// Anything else with one "=" is an implicit curve F(x, y) = 0.
				const fn = this.cx(`(${lhs}) - (${rhs})`, ctx);
				fn.evaluate({ x: 0.31, y: 0.47 });
				return { ...base, kind: "implicit", fn };
			}
		} else if (eqParts.length > 2) {
			throw new Error("a line can contain only one '='");
		}

		const normalized = this.prepare(bodyExpr, ctx);
		const compiled = this.compileFast(normalized, ctx);

		if (usesComplexVariable(normalized)) {
			// Probe once so typos and unknown symbols surface as line errors.
			// A pole at the probe point is fine; only thrown errors matter.
			compiled.evaluate({ z: complex(0.37, 0.61) });
			return { ...base, kind: "complex", fn: compiled, complexStyle };
		}

		compiled.evaluate({ x: 1 });
		return {
			...base,
			kind: "function",
			fn: compiled,
			// Noise drawn at each point (y = random()) jumps everywhere: nothing to mark.
			discontinuityHints: usesRandomStream(normalized)
				? undefined
				: this.denominatorHints(normalized, ctx, piecewise.hints),
		};
	}

	// ---------------------------------------------------------------------------------------
	// Labels with inline math ($...$)
	// ---------------------------------------------------------------------------------------

	/** Set when MathJax output was produced, so its stylesheet gets flushed after the render. */
	private mathRendered = false;

	/**
	 * Puts the values of \val{formula} and \val{formula, decimals} into a label. The formulas
	 * may use parameters, sliders, lets and functions defined above; they redraw with sliders.
	 */
	private fillLabelValues(label: string, ctx: BlockContext): string {
		return fillValues(label, (formula) => {
			const lets = ctx.lets;
			const isFunction = (name: string) =>
				lets?.get(name)?.params != null || typeof builtin(name) === "function" || ctx.defs.has(name);
			const expanded = lets && lets.size > 0 ? substitute(formula, lets, isFunction) : formula;
			return labelNumber(this.cx(expanded, ctx).evaluate());
		});
	}

	/** Fills an HTML element with text, rendering $...$ parts with Obsidian's MathJax. */
	private fillMathText(el: HTMLElement, text: string) {
		if (!hasMath(text)) {
			el.setText(text);
			return;
		}
		for (const part of splitMath(text)) {
			if (!part.math) {
				el.appendChild(document.createTextNode(part.text));
				continue;
			}
			try {
				const math = renderMath(part.text, false);
				// A class of our own, so styles.css can target it without the mjx-container tag.
				math.addClass("qp-math");
				el.appendChild(math);
				this.mathRendered = true;
			} catch {
				el.appendChild(document.createTextNode(texToPlain(`$${part.text}$`)));
			}
		}
	}

	/**
	 * A text label in the SVG. Plain labels are SVG <text>; labels with $...$ become a
	 * <foreignObject> holding MathJax output, with a plain-text fallback for export.
	 */
	private svgLabel(
		text: string,
		x: number,
		y: number,
		anchor: "start" | "middle" | "end",
		style: { color: string; halo: string; size: number; weight?: string; haloWidth?: number }
	): SVGElement {
		const ns = "http://www.w3.org/2000/svg";
		if (!hasMath(text)) {
			const t = document.createElementNS(ns, "text");
			t.setAttribute("x", x.toFixed(1));
			t.setAttribute("y", y.toFixed(1));
			t.setAttribute("text-anchor", anchor);
			t.setAttribute("fill", style.color);
			t.setAttribute("stroke", style.halo);
			t.setAttribute("stroke-width", String(style.haloWidth ?? 4.5));
			t.setAttribute("stroke-linejoin", "round");
			t.setAttribute("paint-order", "stroke fill");
			t.setAttribute("font-family", TIKZ_FONT_FAMILY);
			t.setAttribute("font-size", String(style.size));
			if (style.weight) t.setAttribute("font-weight", style.weight);
			t.textContent = text;
			return t;
		}
		const width = 480;
		const height = style.size * 2.4;
		const fo = document.createElementNS(ns, "foreignObject");
		const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
		fo.setAttribute("x", left.toFixed(1));
		fo.setAttribute("y", (y - style.size * 1.55).toFixed(1));
		fo.setAttribute("width", String(width));
		fo.setAttribute("height", height.toFixed(1));
		fo.setAttribute("data-qp-plain", texToPlain(text));
		fo.setAttribute("data-qp-anchor", anchor);
		fo.setAttribute("data-qp-x", x.toFixed(1));
		fo.setAttribute("data-qp-y", y.toFixed(1));
		fo.setAttribute("data-qp-color", style.color);
		fo.setAttribute("data-qp-size", String(style.size));
		fo.classList.add("qp-math-label");
		const div = createDiv();
		div.classList.add("qp-math-label-inner");
		div.setCssProps({
			"--qp-label-color": style.color,
			"--qp-label-halo": style.halo,
			"--qp-label-size": `${style.size}px`,
			"--qp-label-align": anchor === "start" ? "flex-start" : anchor === "end" ? "flex-end" : "center",
		});
		this.fillMathText(div, text);
		fo.appendChild(div);
		return fo;
	}

	/** Copy of the SVG for export: math labels become plain <text> (MathJax HTML can't be embedded). */
	private exportableSvg(svg: SVGSVGElement): SVGSVGElement {
		const clone = svg.cloneNode(true) as SVGSVGElement;
		for (const fo of Array.from(clone.querySelectorAll("foreignObject.qp-math-label"))) {
			const t = this.svgLabel(
				fo.getAttribute("data-qp-plain") ?? "",
				Number(fo.getAttribute("data-qp-x")),
				Number(fo.getAttribute("data-qp-y")),
				(fo.getAttribute("data-qp-anchor") ?? "start") as "start" | "middle" | "end",
				{
					color: fo.getAttribute("data-qp-color") ?? "currentColor",
					halo: "none",
					size: Number(fo.getAttribute("data-qp-size") ?? 18),
					haloWidth: 0,
				}
			);
			fo.replaceWith(t);
		}
		return clone;
	}

	// ---------------------------------------------------------------------------------------
	// Log axes
	// ---------------------------------------------------------------------------------------

	/** Window for blocks with a log axis: decades around the visible values. */
	private computeLogBounds(items: ParsedItem[], manual: AxisBounds | null, axes: AxisOptions): AxisBounds {
		const linear = this.computeAxisBounds(items);
		let [xMin, xMax] = manual ? [manual.xMin, manual.xMax] : [linear.xMin, linear.xMax];
		if (axes.logX && !manual) {
			const xs: number[] = [];
			for (const it of items) {
				if (it.point) xs.push(it.point.x);
				if (it.areaRange) xs.push(...it.areaRange);
				for (const m of it.markers ?? []) xs.push(m.x);
			}
			[xMin, xMax] = logRange(xs.concat([0.1, 100]), [0.1, 100]);
		}
		if (manual) return { xMin, xMax, yMin: manual.yMin, yMax: manual.yMax };
		if (!axes.logY) return { xMin, xMax, yMin: linear.yMin, yMax: linear.yMax };
		const ys: number[] = [];
		const n = 400;
		const xAt = (i: number) =>
			axes.logX ? xMin * Math.pow(xMax / xMin, i / n) : xMin + ((xMax - xMin) * i) / n;
		for (const it of items) {
			if (it.point) ys.push(it.point.y);
			for (const m of it.markers ?? []) ys.push(m.y);
			if ((it.kind === "function" || it.kind === "area" || it.kind === "riemann") && it.fn) {
				for (let i = 0; i <= n; i++) {
					const y = this.safeEval(it.fn, { x: xAt(i) });
					if (y !== null) ys.push(y);
				}
			} else if (it.kind === "parametric" && it.paramX && it.paramY && it.paramRange) {
				const [t0, t1] = it.paramRange;
				for (let i = 0; i <= n; i++) {
					const y = this.safeEval(it.paramY, { t: t0 + ((t1 - t0) * i) / n });
					if (y !== null) ys.push(y);
				}
			}
		}
		const [yMin, yMax] = logRange(ys, [0.1, 100]);
		return { xMin, xMax, yMin, yMax };
	}

	// ---------------------------------------------------------------------------------------
	// Piecewise definitions
	// ---------------------------------------------------------------------------------------

	/**
	 * Replaces each `{cond: expr, ..., expr}` in a line by a call `__pwN(x)` of a helper function
	 * in the block scope. Returns the new line and the x-values where conditions switch
	 * (from comparisons of x with a constant), used to place jump dots exactly.
	 */
	private expandPiecewise(body: string, ctx: BlockContext): { body: string; hints: number[] } {
		if (!body.includes("{")) return { body, hints: [] };
		const hints: number[] = [];
		let out = body;
		for (const [start, end] of findBraceGroups(body).reverse()) {
			const pieces = parsePiecewise(body.slice(start, end));
			if (!pieces) continue;
			const source = piecewiseToConditional(pieces);
			// Sensitive: the helper's value may be used inside abs(…) and the like (see fastfn.ts).
			const prepared = this.prepare(source, ctx);
			const compiled = this.compileFast(prepared, ctx, true);
			// Pass on only the variables the pieces use (x, y, t), so a y-free piece works in
			// a function of x, a t-only piece in a parametric curve, and both in heatmaps.
			const used = new Set(
				(parse(prepared) as unknown as { filter(cb: (n: { type: string; name?: string }) => boolean): { name?: string }[] })
					.filter((n) => n.type === "SymbolNode")
					.map((n) => n.name as string)
			);
			// Names the block doesn't know are values of the surrounding formula: the index of a
			// sum around the braces (sum({x < 0: k, 1}, k: 1..n)). They are passed on too, so the
			// helper sees the index at each step. Indices of sums inside the braces stay local.
			const inner = seriesIndexNames(prepared);
			const outer = [...used].filter(
				(n) =>
					!["x", "y", "t"].includes(n) &&
					!inner.has(n) &&
					!(n in ctx.scope) &&
					builtin(n) === undefined &&
					!(n in SCOPE_OVERRIDES) &&
					!["__sum", "__prod", "__series"].includes(n)
			);
			const vars = ["x", "y", "t"].filter((v) => used.has(v)).concat(outer);
			const name = `__pw${(ctx.pieces = (ctx.pieces ?? 0) + 1)}`;
			// One scope object per helper, refilled on each call (arguments are evaluated before).
			const local: Record<string, unknown> = {};
			ctx.scope[name] = (...args: unknown[]) => {
				for (let i = 0; i < vars.length; i++) local[vars[i]] = args[i];
				return this.evalAt(compiled, local);
			};
			// Probe so bad syntax inside the braces is reported on this line.
			compiled.evaluate(Object.fromEntries(vars.map((v) => [v, 0.37])));
			for (const p of pieces) if (p.cond) hints.push(...this.conditionBoundaries(p.cond, ctx));
			out = out.slice(0, start) + `${name}(${vars.join(", ")})` + out.slice(end);
		}
		return { body: out, hints };
	}

	/** Constants c in comparisons like x < c, c <= x < d, x == c. */
	private conditionBoundaries(cond: string, ctx: BlockContext): number[] {
		const out: number[] = [];
		const relational = new Set(["smaller", "larger", "smallerEq", "largerEq", "equal", "unequal"]);
		type N = {
			type: string;
			name?: string;
			fn?: string;
			args?: N[];
			params?: N[];
			filter(cb: (n: N) => boolean): N[];
			toString(): string;
		};
		const isX = (n: N) => n.type === "SymbolNode" && n.name === "x";
		const mentionsX = (n: N) => n.filter((m) => isX(m)).length > 0;
		const tryPair = (a: N, b: N) => {
			if (isX(a) && !mentionsX(b)) {
				try {
					const v = Number(this.compileFast(b.toString(), ctx).evaluate());
					if (Number.isFinite(v)) out.push(v);
				} catch {
					// not a constant
				}
			}
		};
		try {
			const root = parse(this.prepare(cond.replace(/≤/g, "<=").replace(/≥/g, ">="), ctx)) as unknown as N;
			root.filter(() => true).forEach((n) => {
				const operands =
					n.type === "RelationalNode" ? n.params : n.type === "OperatorNode" && relational.has(String(n.fn)) ? n.args : null;
				if (!operands) return;
				for (let i = 0; i + 1 < operands.length; i++) {
					tryPair(operands[i], operands[i + 1]);
					tryPair(operands[i + 1], operands[i]);
				}
			});
		} catch {
			// hints are optional
		}
		return out;
	}

	/**
	 * Likely discontinuities of an expression in [lo, hi]: zeros of denominators (including
	 * those of tan, cot, sec, csc and of user functions called as f(x)), plus fixed hints.
	 */
	private denominatorHints(expr: string, ctx: BlockContext, fixed: number[]): (lo: number, hi: number) => number[] {
		type N = { type: string; op?: string; name?: string; fn?: { name?: string }; args?: N[]; filter(cb: (n: N) => boolean): N[]; toString(): string };
		const denominators: string[] = [];
		const visit = (node: N, depth: number) => {
			if (depth > 4) return;
			node.filter(() => true).forEach((n) => {
				if (n.type === "OperatorNode" && n.op === "/" && n.args?.[1]) denominators.push(n.args[1].toString());
				if (n.type === "OperatorNode" && n.op === "^" && n.args?.[1]) {
					// x^(-1), x^-2
					const ex = n.args[1].toString().replace(/[()\s]/g, "");
					if (/^-\d/.test(ex) && n.args[0]) denominators.push(n.args[0].toString());
				}
				if (n.type === "FunctionNode" && n.args?.length === 1) {
					const name = n.fn?.name ?? "";
					const arg = n.args[0].toString();
					if (name === "tan" || name === "sec") denominators.push(`cos(${arg})`);
					if (name === "cot" || name === "csc") denominators.push(`sin(${arg})`);
					const def = ctx.defs.get(name);
					if (def && def.param === "x" && arg.trim() === "x") {
						visit(def.body as unknown as N, depth + 1);
					}
				}
			});
		};
		try {
			visit(parse(expr), 0);
		} catch {
			// no hints
		}
		// Denominators with the index of a sum (1/(x - k)) have no value of their own.
		const indices = seriesIndexNames(expr);
		const usesIndex = (d: string) => [...indices].some((k) => new RegExp(`(^|[^A-Za-z0-9_])${k}([^A-Za-z0-9_]|$)`).test(d));
		const fns = denominators.filter((d) => !usesIndex(d)).slice(0, 12).flatMap((d) => {
			try {
				const fn = this.compileFast(d, ctx);
				return [(x: number) => this.safeEval(fn, { x }) ?? NaN];
			} catch {
				return [];
			}
		});
		return (lo, hi) => {
			const out = fixed.filter((h) => h > lo && h < hi);
			for (const g of fns) out.push(...findRoots(g, lo, hi, { samples: 800, touching: true }).slice(0, 80));
			return out;
		};
	}

	// ---------------------------------------------------------------------------------------
	// Expression helpers: block scope, user functions, derivatives
	// ---------------------------------------------------------------------------------------

	/** Applies the block's prime notation (f'(x) → f__d(x)) and the usual shorthand rewriting. */
	/** `values`: names that are numbers in this formula (the parameters of a definition). */
	private prepare(expr: string, ctx: BlockContext, values?: ReadonlySet<string>): string {
		// sum(term, k: a..b) → __sum(term, k, a, b) first, before its ".." and ":" meet the other rewrites.
		const series = rewriteSeries(expr);
		return this.explicitProducts(this.normalizeExpression(this.rewritePrimes(series, ctx)), ctx, values);
	}

	/**
	 * mathjs reads `name (...)` as a call even when `name` is a number, so `pi (x - 1)`,
	 * `a (x + 1)` or `x (x - 1)` failed with "'pi' is not a function". A `*` goes in after
	 * plot variables, constants and parameters; functions keep their calls.
	 */
	private explicitProducts(expr: string, ctx: BlockContext, values?: ReadonlySet<string>): string {
		if (!expr.includes("(")) return expr;
		// Indices of sums are numbers inside them: k (x + 1) is a product.
		const indices = expr.includes("__") ? seriesIndexNames(expr) : null;
		return expr.replace(/[A-Za-z_][A-Za-z0-9_]*(?=\s*\()/g, (name: string, offset: number) => {
			// Part of a number or a longer token (1e5, a.b): not a name of its own.
			if (offset > 0 && /[A-Za-z0-9_.]/.test(expr[offset - 1])) return name;
			if (indices?.has(name) || values?.has(name)) return `${name} *`;
			const bound = ctx.scope[name];
			if (typeof bound === "function" || ctx.defs.has(name)) return name;
			const value = typeof bound === "number" || PLOT_VALUE_NAMES.has(name);
			return value ? `${name} *` : name;
		});
	}

	/** Compiles an expression for this block: it sees the block's parameters and user functions. */
	private cx(expr: string, ctx: BlockContext): EvalFunction {
		return this.compileFast(this.prepare(expr, ctx), ctx);
	}

	/**
	 * bindScope(compile(prepared)) plus, when the formula is plain real arithmetic, a native
	 * evaluator that safeEval uses instead of mathjs (much faster for heatmaps and regions).
	 */
	private compileFast(prepared: string, ctx: BlockContext, sensitive = false): EvalFunction {
		const node = parse(prepared);
		const fn: FastEvalFunction = this.bindScope(compileWithSeries(node), ctx);
		const real = nativeReal(node, ctx.scope, { functions: SCOPE_OVERRIDES, sensitive });
		if (real) fn.real = real;
		fn.makeComplex = () => nativeComplex(node, ctx.scope, SCOPE_OVERRIDES);
		return fn;
	}

	/** The compiled formula evaluated in the block scope: call scope, then parameters and functions, then overrides. */
	private bindScope(fn: EvalFunction, ctx: BlockContext): EvalFunction {
		return {
			evaluate: (s?: Record<string, unknown>): unknown =>
				fn.evaluate(new LayeredScope([s ?? {}, ctx.scope, SCOPE_OVERRIDES, SERIES_SCOPE])) as unknown,
		};
	}

	/**
	 * Evaluates a compiled formula at a point: natively when it can (see fastfn.ts), else
	 * with mathjs. Returns whatever mathjs would (numbers, complex numbers, booleans).
	 */
	private evalAt(fn: EvalFunction, scope: Record<string, unknown>): unknown {
		const fast = fn as FastEvalFunction;
		let pointFallback = false;
		if (fast.real) {
			try {
				return fast.real(scope);
			} catch (err) {
				if (err === NATIVE_FALLBACK) fast.real = undefined;
				else if (err === POINT_FALLBACK) pointFallback = true;
				else throw err;
			}
		}
		// Complex steps or a complex value (a piecewise part like {x < 0: exp(i k x), 0} inside a
		// sum): the native complex evaluator, which gives mathjs' values and its Complex class.
		// It is built only once real evaluation has failed, so plain real formulas never pay for it.
		if (!fast.real || pointFallback) {
			if (fast.complex === undefined) fast.complex = fast.makeComplex?.() ?? null;
			if (fast.complex) {
				try {
					return fast.complex(scope);
				} catch (err) {
					if (err === COMPLEX_FALLBACK) fast.complex = null;
					else if (err !== COMPLEX_POINT_FALLBACK) throw err;
				}
			}
		}
		return fn.evaluate(scope);
	}

	/** Wraps a JS function of x as an EvalFunction. */
	private jsFunction(f: (x: number) => number): EvalFunction {
		return this.jsScopeFunction((s) => f(Number(s.x)));
	}

	private jsScopeFunction(f: (s: Record<string, unknown>) => number): EvalFunction {
		return { evaluate: (s?: Record<string, unknown>) => f(s ?? {}) };
	}

	/** Evaluates a constant expression (bounds, initial values) in the block scope. */
	private num(expr: string, ctx: BlockContext, what: string): number {
		const v = Number(this.cx(expr, ctx).evaluate());
		if (!Number.isFinite(v)) throw new Error(`invalid ${what} "${expr}"`);
		return v;
	}

	/** `f` → `f(x)` when f is a user function, so tangent(f, 1) and tangent(f(x), 1) both work. */
	private asFunctionOfX(arg: string, ctx: BlockContext): string {
		const name = arg.trim();
		return /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && ctx.defs.has(name) ? `${name}(x)` : arg;
	}

	/** If the whole string is one call `name(args)`, returns its parts. */
	private wholeCall(s: string): { name: string; args: string } | null {
		const m = s.match(/^([A-Za-z][A-Za-z0-9_]*)\s*\(/);
		if (!m || !s.endsWith(")")) return null;
		let depth = 0;
		for (let i = m[0].length - 1; i < s.length; i++) {
			if (s[i] === "(") depth++;
			else if (s[i] === ")") {
				depth--;
				if (depth === 0 && i !== s.length - 1) return null;
			}
		}
		return depth === 0 ? { name: m[1], args: s.slice(m[0].length, -1) } : null;
	}

	/** Splits at each `=` that is not part of <=, >=, == or != (those are comparisons). */
	private splitAtEquals(s: string): string[] {
		const parts: string[] = [];
		let start = 0;
		for (let i = 0; i < s.length; i++) {
			if (s[i] !== "=") continue;
			if ("<>!=".includes(s[i - 1] ?? "") || s[i + 1] === "=") continue;
			parts.push(s.slice(start, i));
			start = i + 1;
		}
		parts.push(s.slice(start));
		return parts;
	}

	/** Splits `lhs < rhs` (also <=, >=, >, ≤, ≥). Returns null if there is no relation. */
	private splitRelation(s: string): { lhs: string; rhs: string; op: "<" | "<=" | ">" | ">=" } | null {
		const m = s.match(/^([^<>≤≥]+?)\s*(<=|>=|≤|≥|<|>)\s*([^<>≤≥]+)$/);
		if (!m) {
			if (/[<>≤≥]/.test(s)) throw new Error("use a single inequality like x^2 + y^2 < 4");
			return null;
		}
		const op = m[2] === "≤" ? "<=" : m[2] === "≥" ? ">=" : (m[2] as "<" | "<=" | ">" | ">=");
		return { lhs: m[1].trim(), rhs: m[3].trim(), op };
	}

	/**
	 * Registers the block's recursive definitions (see recurrence.ts): `a(n) = …` lines with
	 * any parameter names but x and z, their initial values (`a(0) = 1` lines, or after the
	 * formula), and returns the lines it handled. `skipped(i)`: lines already handled.
	 */
	private registerDefinitions(
		lines: string[],
		rawLines: string[],
		ctx: BlockContext,
		errors: string[],
		skipped: (i: number) => boolean
	): number[] {
		// Reported in line order at the end, whichever step found them.
		const found: Array<{ idx: number; message: string }> = [];
		const lineError = (idx: number, err: unknown) => found.push({ idx, message: (err as Error).message });
		const report = () => {
			for (const e of found.sort((a, b) => a.idx - b.idx)) {
				errors.push(`Line ${e.idx + 1} ("${rawLines[e.idx]}"): ${e.message}`);
			}
		};
		const bodyOf = (line: string) => (line.match(/^(.*?)(\s*\[[^\]]*\])?\s*$/)?.[1] ?? line).trim();
		const handled: number[] = [];
		const defs: Array<{ idx: number; def: Definition }> = [];
		lines.forEach((line, idx) => {
			if (skipped(idx)) return;
			try {
				const def = parseDefinition(bodyOf(line));
				if (!def) return;
				handled.push(idx);
				const taken =
					defs.some((d) => d.def.name === def.name)
						? "is already defined in this block"
						: typeof ctx.scope[def.name] === "number"
							? "is a parameter of this block"
							: builtin(def.name) !== undefined
								? "is a built-in function or constant"
								: null;
				if (taken) throw new Error(`${def.name} ${taken}; choose another name`);
				defs.push({ idx, def });
			} catch (err) {
				// A definition with a mistake: reported once, not parsed again as something else.
				if (!handled.includes(idx)) handled.push(idx);
				lineError(idx, err);
			}
		});
		if (defs.length === 0) {
			report();
			return handled;
		}

		// Initial values: on their own lines, or after the formula.
		const names = new Set(defs.map((d) => d.def.name));
		const initials: Array<{ idx: number; name: string; args: string[]; value: string }> = [];
		for (const { idx, def } of defs) for (const init of def.initials) initials.push({ idx, ...init });
		lines.forEach((line, idx) => {
			if (skipped(idx) || handled.includes(idx)) return;
			const init = parseInitialValue(bodyOf(line), names);
			if (!init) return;
			handled.push(idx);
			initials.push({ idx, ...init });
		});

		// The functions first (each formula may call any of them), then their formulas.
		const depth = { now: 0 };
		const values = new Map<string, Map<string, unknown>>();
		const evaluators = new Map<string, (args: unknown[]) => unknown>();
		const tails = new Map<string, TailState>();
		const recursive = (body: string) => [...names].some((n) => new RegExp(`(^|[^A-Za-z0-9_.])${n}\\s*\\(`).test(body));
		for (const { def } of defs) {
			const start = new Map<string, unknown>();
			values.set(def.name, start);
			const tail: TailState = { loop: false, args: null };
			tails.set(def.name, tail);
			let evaluate: ((args: unknown[]) => unknown) | undefined;
			ctx.scope[def.name] = makeSequence({
				name: def.name,
				arity: def.params.length,
				evaluate: (args) => {
					evaluate ??= evaluators.get(def.name);
					if (!evaluate) throw new Error(`${def.name} could not be defined`);
					return evaluate(args);
				},
				initials: start,
				depth,
				recursive: recursive(def.body),
				tail,
			});
		}
		for (const { idx, def } of defs) {
			try {
				evaluators.set(def.name, this.compileDefinition(def, ctx, tails.get(def.name) as TailState));
			} catch (err) {
				lineError(idx, err);
			}
		}
		for (const init of initials) {
			try {
				const def = defs.find((d) => d.def.name === init.name)?.def;
				if (def && init.args.length !== def.params.length) {
					throw new Error(`${init.name} takes ${def.params.length} argument${def.params.length === 1 ? "" : "s"}`);
				}
				const key = argumentKey(init.args.map((a) => this.num(a, ctx, `argument of ${init.name}`)));
				values.get(init.name)?.set(key ?? "", this.num(init.value, ctx, `initial value of ${init.name}`));
			} catch (err) {
				lineError(init.idx, err);
			}
		}
		report();
		return handled;
	}

	/**
	 * The formula of a definition as a function of its argument list: native when the
	 * formula allows (real or complex arguments), else mathjs. `u(n + 1) = f(u(n))` becomes
	 * `u(n) = f(u(n - 1))`. A formula that calls itself only as its last step is compiled to
	 * hand that call back in `tail` (makeSequence then runs it as a loop).
	 */
	private compileDefinition(def: Definition, ctx: BlockContext, tail: TailState): (args: unknown[]) => unknown {
		const params = def.params.map((p) => p.name);
		const isFunction = (n: string) => typeof builtin(n) === "function" || typeof ctx.scope[n] === "function";
		const shifted = new Map(
			def.params
				.filter((p) => p.shift !== 0)
				.map((p) => [p.name, { name: p.name, params: null, body: `${p.name} ${p.shift > 0 ? "-" : "+"} ${Math.abs(p.shift)}`, line: -1 }])
		);
		const body = shifted.size > 0 ? substitute(def.body, shifted, isFunction) : def.body;
		const node = parse(this.prepare(body, ctx, new Set(params)));
		// Names the formula can't know: a typo, or x and y, which have no value here.
		const known = (n: string) =>
			// __sum and __prod: sum(…) and prod(…) after rewriteSeries (see series.ts).
			params.includes(n) || n in ctx.scope || builtin(n) !== undefined || n === "__series" || n === "__sum" || n === "__prod";
		const indices = seriesIndexNames(node.toString());
		const unknown = (node as unknown as { filter(cb: (n: { type: string; name?: string }) => boolean): Array<{ name?: string }> })
			.filter((n) => n.type === "SymbolNode")
			.map((n) => n.name ?? "")
			.find((n) => !known(n) && !indices.has(n) && !(n in SCOPE_OVERRIDES));
		if (unknown !== undefined) {
			throw new Error(
				["x", "y", "t"].includes(unknown)
					? `${unknown} has no value in ${def.name}(…); use only ${params.join(", ")}, parameters and sliders`
					: `Undefined symbol ${unknown}`
			);
		}
		const compiled = compileWithSeries(node);
		const tailNodes = tailCalls(node, def.name, params.length);
		const loop = tailNodes ? { nodes: tailNodes, state: tail } : undefined;
		// Real arguments live in cells the native formula reads directly.
		const cells = params.map(() => ({ v: 0 }));
		const cellMap = new Map(params.map((p, i) => [p, cells[i]]));
		let real = nativeReal(node, ctx.scope, { functions: SCOPE_OVERRIDES, sensitive: true, tail: loop, cells: cellMap });
		// Without a native evaluator the formula calls itself through mathjs: no loop then.
		tail.loop = loop !== undefined && real !== null;
		// For complex arguments (m(n, c) = m(n - 1, c)^2 + c at c = z): built on first use.
		let complex: NativeComplexFn | null | undefined;
		const count = params.length;
		const none: Record<string, unknown> = {};
		const localComplex: Record<string, unknown> = {};
		// Evaluations of this formula running now: a recursive call reuses the same scope object
		// and must put the outer arguments back afterwards.
		let activeReal = 0;
		let activeComplex = 0;
		return (args) => {
			tail.args = null;
			let numbers = true;
			let complexOrNumbers = true;
			for (let i = 0; i < count; i++) {
				const a = args[i];
				if (typeof a !== "number") {
					numbers = false;
					if (!isComplexValue(a)) complexOrNumbers = false;
				}
			}
			if (real && numbers) {
				const saved = activeReal > 0 ? cells.map((c) => c.v) : null;
				for (let i = 0; i < count; i++) cells[i].v = args[i] as number;
				activeReal++;
				try {
					return real(none);
				} catch (err) {
					if (err === NATIVE_FALLBACK) real = null;
					else if (err !== POINT_FALLBACK) throw err;
				} finally {
					activeReal--;
					if (saved) for (let i = 0; i < count; i++) cells[i].v = saved[i];
				}
				tail.args = null;
			} else if (!numbers && complexOrNumbers) {
				if (complex === undefined) complex = nativeComplex(node, ctx.scope, SCOPE_OVERRIDES, tail.loop ? loop : undefined);
				if (complex) {
					const saved = activeComplex > 0 ? params.map((p) => localComplex[p]) : null;
					for (let i = 0; i < count; i++) localComplex[params[i]] = args[i];
					activeComplex++;
					try {
						return complex(localComplex);
					} catch (err) {
						if (err === COMPLEX_FALLBACK) complex = null;
						else if (err !== COMPLEX_POINT_FALLBACK) throw err;
					} finally {
						activeComplex--;
						if (saved) for (let i = 0; i < count; i++) localComplex[params[i]] = saved[i];
					}
					tail.args = null;
				}
			}
			const own: Record<string, unknown> = {};
			for (let i = 0; i < count; i++) own[params[i]] = args[i];
			return compiled.evaluate(new LayeredScope([own, ctx.scope, SCOPE_OVERRIDES, SERIES_SCOPE])) as unknown;
		};
	}

	/** Registers `name(param) = body` so later lines can call name(...), name'(...), name''(...). */
	private registerFunction(name: string, param: string, body: string, ctx: BlockContext) {
		const prepared = this.prepare(body, ctx);
		const node = parse(prepared);
		const compiled = compileWithSeries(node);
		ctx.defs.set(name, { param, body: node });
		// Real arguments: a native body when the formula allows (sensitive, because the caller
		// may turn a complex value back into a real one, as in abs(f(x))).
		let native = nativeReal(node, ctx.scope, { functions: SCOPE_OVERRIDES, sensitive: true });
		const local: Record<string, unknown> = {};
		ctx.scope[name] = (arg: unknown): unknown => {
			if (native && typeof arg === "number") {
				const prev = local[param];
				local[param] = arg;
				try {
					return native(local);
				} catch (err) {
					if (err === NATIVE_FALLBACK) native = null;
					else if (err !== POINT_FALLBACK) throw err;
				} finally {
					local[param] = prev;
				}
			}
			return compiled.evaluate(new LayeredScope([{ [param]: arg }, ctx.scope, SCOPE_OVERRIDES, SERIES_SCOPE])) as unknown;
		};
	}

	/** Rewrites f'(…) and f''(…) for user functions f into calls of derivative functions. */
	private rewritePrimes(expr: string, ctx: BlockContext): string {
		return expr.replace(
			/\b([A-Za-z][A-Za-z0-9_]*)\s*(''|′′|″|'|′)\s*\(/g,
			(_m, name: string, primes: string) => {
				const order: 1 | 2 = primes === "'" || primes === "′" ? 1 : 2;
				if (!ctx.defs.has(name)) {
					throw new Error(`${name}${"'".repeat(order)}: define ${name}(x) = ... in this block first`);
				}
				const key = `${name}__${order === 1 ? "d" : "dd"}`;
				if (!(key in ctx.scope)) {
					const deriv = this.derivativeFunction(`${name}(x)`, order, ctx);
					ctx.scope[key] = (arg: unknown) => {
						if (typeof arg !== "number") throw new Error(`${name}${"'".repeat(order)} needs a real argument`);
						return deriv.evaluate({ x: arg }) as unknown;
					};
				}
				return `${key}(`;
			}
		);
	}

	/**
	 * d^order/dx^order of an expression in x, evaluated pointwise with series arithmetic;
	 * falls back to finite differences for functions without series rules (gamma, zeta, ...).
	 */
	private derivativeFunction(expr: string, order: 1 | 2, ctx: BlockContext): EvalFunction {
		const prepared = this.prepare(expr, ctx);
		const node = parse(prepared) as unknown as ExprNode;
		const plain = this.compileFast(prepared, ctx);
		const numeric = (x: number) =>
			numericDerivative((t) => Number(this.evalAt(plain, { x: t })), x, order);
		return this.jsFunction((x) => {
			try {
				return derivativeAt(node, "x", x, order, ctx);
			} catch (err) {
				if (err instanceof UnsupportedError) return numeric(x);
				// Kinks like abs at 0: the derivative does not exist at this one point.
				if (err instanceof RangeError) return NaN;
				throw err;
			}
		});
	}

	/** Taylor coefficients of an expression in x around a, with a Cauchy-integral fallback. */
	private taylorOf(expr: string, a: number, n: number, ctx: BlockContext): number[] {
		const prepared = this.prepare(expr, ctx);
		const node = parse(prepared) as unknown as ExprNode;
		try {
			return taylorCoefficients(node, "x", a, n, ctx);
		} catch (err) {
			if (err instanceof RangeError) {
				throw new Error(`no Taylor expansion at x = ${a} (${err.message})`, { cause: err });
			}
			if (!(err instanceof UnsupportedError)) throw err;
		}
		// Functions like gamma or zeta: use their complex values on a small circle around a.
		const plain = this.bindScope(compile(prepared), ctx);
		try {
			return cauchyCoefficients((re, im) => {
				try {
					return toComplexParts(plain.evaluate({ x: complex(re, im) }));
				} catch {
					return null;
				}
			}, a, n);
		} catch {
			throw new Error(`no Taylor expansion at x = ${a}: the function is not analytic there`);
		}
	}

	/** Parses `y' = f(x, y), y(a) = b, ...` or `y'' = f(x, y, y'), y(a) = b, y'(a) = c`. */
	private parseOdeItem(
		rawBody: string,
		fieldRequested: boolean,
		base: Omit<ParsedItem, "kind">,
		ctx: BlockContext
	): ParsedItem {
		const spec = parseOdeSpec(rawBody);
		if (!spec) throw new Error("not a differential equation");
		const fn = this.cx(spec.rhs, ctx);
		// Probe once so unknown symbols surface as line errors.
		fn.evaluate({ x: 0.31, y: 0.47, yp: 0.23 });
		if (spec.order === 1 && /\byp\b/.test(spec.rhs)) {
			throw new Error("y' appears on the right-hand side; did you mean y'' = ...?");
		}
		if (spec.order === 2 && fieldRequested) {
			throw new Error("[field] slope fields are only drawn for first-order equations y' = f(x, y)");
		}
		const starts = groupConditions(
			spec.order,
			spec.conditions.map((c) => ({
				deriv: c.deriv,
				at: this.num(c.at, ctx, "initial point"),
				value: this.num(c.value, ctx, "initial value"),
			}))
		);
		return {
			...base,
			kind: "ode",
			fn,
			odeOrder: spec.order,
			odeStarts: starts,
			// Without initial conditions a first-order equation is shown as its slope field.
			odeField: fieldRequested || starts.length === 0,
		};
	}

	/** Parses `x' = P(x, y), y' = Q(x, y), (x0, y0), ...`. */
	private parsePhaseItem(
		rawBody: string,
		fieldRequested: boolean,
		base: Omit<ParsedItem, "kind">,
		ctx: BlockContext
	): ParsedItem {
		const sys = parsePhaseSystem(this.splitTopLevelArgs(rawBody));
		if (!sys) throw new Error("write a system as x' = P(x, y), y' = Q(x, y), (x0, y0), ...");
		if (/(^|[^A-Za-z0-9_])t([^A-Za-z0-9_]|$)/.test(`${sys.p} ${sys.q}`)) {
			throw new Error("only autonomous systems (no t on the right-hand side) can be drawn as phase portraits");
		}
		const fn = this.cx(sys.p, ctx);
		const fn2 = this.cx(sys.q, ctx);
		fn.evaluate({ x: 0.31, y: 0.47 });
		fn2.evaluate({ x: 0.31, y: 0.47 });
		const starts = sys.rest.map((part) => {
			const m = part.match(/^\((.+)\)$/);
			const xy = m ? this.splitTopLevelArgs(m[1]) : [];
			if (xy.length !== 2) throw new Error(`"${part}" is not a starting point; write (x0, y0)`);
			return { x: this.num(xy[0], ctx, "starting point"), y: this.num(xy[1], ctx, "starting point") };
		});
		return {
			...base,
			kind: "phase",
			fn,
			fn2,
			phaseStarts: starts,
			odeField: fieldRequested || starts.length === 0,
			unitArrows: true,
		};
	}

	private odeRhs(fn: EvalFunction): OdeRhs {
		return (x, y, yp) => this.safeEval(fn, { x, y, yp }) ?? NaN;
	}

	/** Solves every initial condition of an ODE item across the x-range of `bounds`. */
	private solveOdeItem(item: ParsedItem, bounds: AxisBounds, steps = 2000): OdeCurve[] {
		if (!item.fn || !item.odeOrder || !item.odeStarts) return [];
		const rhs = this.odeRhs(item.fn);
		const ySpan = bounds.yMax - bounds.yMin;
		return item.odeStarts.map((start) =>
			solveOde(item.odeOrder as OdeOrder, rhs, start, {
				xMin: bounds.xMin,
				xMax: bounds.xMax,
				steps,
				yLo: bounds.yMin - 20 * ySpan,
				yHi: bounds.yMax + 20 * ySpan,
			})
		);
	}

	/** Short line segments with slope f(x, y) on a grid, as an SVG path. */
	private buildSlopeFieldPath(
		fn: EvalFunction,
		bounds: AxisBounds,
		plotHeight: number,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const cols = 28;
		const cell = PLOT_WIDTH / cols;
		const rows = Math.max(4, Math.round(plotHeight / cell));
		const cellY = plotHeight / rows;
		const half = Math.min(cell, cellY) * 0.36;
		// SVG units per math unit; y is flipped.
		const sx = PLOT_WIDTH / (bounds.xMax - bounds.xMin);
		const sy = plotHeight / (bounds.yMax - bounds.yMin);
		const rhs = this.odeRhs(fn);
		const parts: string[] = [];
		for (let i = 0; i < cols; i++) {
			const px = PLOT_LEFT + (i + 0.5) * cell;
			const x = bounds.xMin + (px - PLOT_LEFT) / sx;
			for (let j = 0; j < rows; j++) {
				const py = PLOT_TOP + (j + 0.5) * cellY;
				const y = bounds.yMax - (py - PLOT_TOP) / sy;
				const m = rhs(x, y, NaN);
				if (!Number.isFinite(m)) continue;
				let dx = sx;
				let dy = -m * sy;
				const len = Math.hypot(dx, dy);
				dx = (dx / len) * half;
				dy = (dy / len) * half;
				const cx = toSvgX(x);
				const cy = toSvgY(y);
				parts.push(
					`M ${(cx - dx).toFixed(1)} ${(cy - dy).toFixed(1)} L ${(cx + dx).toFixed(1)} ${(cy + dy).toFixed(1)}`
				);
			}
		}
		return parts.join(" ");
	}

	private curveToPath(
		curve: OdeCurve,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const parts: string[] = [];
		for (let i = 0; i < curve.xs.length; i++) {
			const cmd = i === 0 ? "M" : "L";
			parts.push(`${cmd} ${toSvgX(curve.xs[i]).toFixed(2)} ${toSvgY(curve.ys[i]).toFixed(2)}`);
		}
		return parts.join(" ");
	}

	private splitTopLevelArgs(str: string): string[] {
		const args: string[] = [];
		let depth = 0;
		let current = "";
		for (let i = 0; i < str.length; i++) {
			const ch = str[i];
			if (ch === "(") depth++;
			else if (ch === ")") depth--;

			if (ch === "," && depth === 0) {
				args.push(current.trim());
				current = "";
			} else {
				current += ch;
			}
		}
		if (current.trim().length > 0) {
			args.push(current.trim());
		}
		return args;
	}

	private normalizeExpression(expr: string): string {
		let s = expr.trim();
		s = s.replace(/\|([^|]+)\|/g, "abs($1)");
		s = s.replace(
			/\b(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|ln|log)\^(\d+)\s*\(([^)]+)\)/gi,
			"($1($3))^$2"
		);
		s = s.replace(
			/\b(sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|sqrt|abs|ln|log|exp)([xtz])\b/gi,
			"$1($2)"
		);
		if (this.settings.logIsBase10) {
			s = s.replace(/\blog\s*\(/gi, "log10(");
		}
		s = s.replace(/\bln\s*\(/gi, "log(");
		// 2x → 2*x, 3(x+1) → 3*(x+1); digits inside names (f2, x1) are left alone, and so are
		// exponents: 1e5 and 2.5e-3 are numbers, 1e-3x is 1e-3*x.
		s = s.replace(/(^|[^A-Za-z_\d.])(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![eE][+-]?\d)(?=[a-zA-Z(])/g, "$1$2*");
		s = s.replace(/\)([a-zA-Z0-9(])/g, ")*$1");
		return s;
	}

	private computeAxisBounds(items: ParsedItem[]): AxisBounds {
		let xMin = this.settings.defaultXMin;
		let xMax = this.settings.defaultXMax;
		let yMin = this.settings.defaultYMin;
		let yMax = this.settings.defaultYMax;

		if (!this.settings.autoExpandAxes || items.length === 0) {
			return { xMin, xMax, yMin, yMax };
		}

		const interestX: number[] = [];
		const interestY: number[] = [];

		for (const item of items) {
			if (item.kind === "point" && item.point) {
				interestX.push(item.point.x);
				interestY.push(item.point.y);
			} else if (item.kind === "text" && item.labelAt) {
				interestX.push(item.labelAt.x);
				interestY.push(item.labelAt.y);
			} else if (item.kind === "vline" && item.vlineX !== undefined) {
				if (Math.abs(item.vlineX) <= 100) {
					interestX.push(item.vlineX);
				}
			} else if (item.kind === "area" && item.fn && item.areaRange) {
				const [a, b] = item.areaRange;
				interestX.push(a, b);
				const steps = 120;
				for (let i = 0; i <= steps; i++) {
					const x = a + ((b - a) * i) / steps;
					const y1 = this.safeEval(item.fn, { x });
					if (y1 !== null && Math.abs(y1) <= 100) interestY.push(y1);
					if (item.fn2) {
						const y2 = this.safeEval(item.fn2, { x });
						if (y2 !== null && Math.abs(y2) <= 100) interestY.push(y2);
					}
				}
			} else if (item.kind === "parametric" && item.paramX && item.paramY && item.paramRange) {
				const [t0, t1] = item.paramRange;
				const steps = 300;
				for (let i = 0; i <= steps; i++) {
					const t = t0 + ((t1 - t0) * i) / steps;
					const px = this.safeEval(item.paramX, { t });
					const py = this.safeEval(item.paramY, { t });
					if (px !== null && py !== null && Math.abs(px) <= 100 && Math.abs(py) <= 100) {
						interestX.push(px);
						interestY.push(py);
					}
				}
			} else if (item.kind === "implicit" && item.fn) {
				// Find where the curve is on a coarse grid over [-50, 50]², so a circle of radius 8
				// is not cut off by the default ±5 window.
				const F = item.fn;
				const n = 100;
				const grid = sampleGrid((x, y) => this.safeEval(F, { x, y }) ?? NaN, -50, 50, -50, 50, n, n);
				const step = 100 / n;
				for (const line of marchingSquares(grid, 0)) {
					// Only closed curves (circles, ellipses); unbounded ones like y² = x³ - x
					// would otherwise stretch the window to the edge of the scan.
					const [a0, a1] = line[0];
					const [b0, b1] = line[line.length - 1];
					if (Math.hypot(a0 - b0, a1 - b1) > 1e-9) continue;
					for (const [gi, gj] of line) {
						interestX.push(-50 + gi * step);
						interestY.push(-50 + gj * step);
					}
				}
			} else if (item.kind === "riemann" && item.riemannPieces && item.areaRange) {
				interestX.push(...item.areaRange);
				for (const p of item.riemannPieces) {
					if (Math.abs(p.h0) <= 100) interestY.push(p.h0);
					if (Math.abs(p.h1) <= 100) interestY.push(p.h1);
				}
			} else if (item.kind === "phase" && item.phaseStarts) {
				for (const s of item.phaseStarts) {
					interestX.push(s.x);
					interestY.push(s.y);
				}
			} else if (item.kind === "ode" && item.odeStarts) {
				// Keep initial points and the turning points of each solution in view,
				// like extrema of ordinary functions; monotone blow-ups don't stretch the axes.
				for (const s of item.odeStarts) {
					interestX.push(s.x0);
					interestY.push(s.y0);
				}
				const curves = this.solveOdeItem(
					item,
					{ xMin, xMax, yMin: -100, yMax: 100 },
					600
				);
				for (const c of curves) {
					for (let i = 1; i < c.ys.length - 1; i++) {
						const d1 = c.ys[i] - c.ys[i - 1];
						const d2 = c.ys[i + 1] - c.ys[i];
						if (d1 * d2 < 0 && Math.abs(c.ys[i]) <= 80) interestY.push(c.ys[i]);
					}
				}
			} else if (item.kind === "function" && item.fn) {
				for (const m of item.markers ?? []) {
					interestX.push(m.x);
					interestY.push(m.y);
				}
				const scanMin = -60;
				const scanMax = 60;
				const step = 0.05;
				const n = Math.floor((scanMax - scanMin) / step);

				const extrema: Array<{ x: number; y: number }> = [];
				let yPrev2: number | null = null;
				let yPrev1: number | null = null;
				let xPrev1 = scanMin;

				for (let i = 0; i <= n; i++) {
					const x = scanMin + i * step;
					const y = this.safeEval(item.fn, { x });

					if (y !== null && yPrev1 !== null && yPrev2 !== null) {
						const d1 = yPrev1 - yPrev2;
						const d2 = y - yPrev1;
						if (
							d1 * d2 <= 0 &&
							!(d1 === 0 && d2 === 0) &&
							Math.abs(d1) < 2.5 &&
							Math.abs(d2) < 2.5 &&
							Math.abs(yPrev1) <= 80
						) {
							extrema.push({ x: xPrev1, y: yPrev1 });
						}
					}

					yPrev2 = yPrev1;
					yPrev1 = y;
					xPrev1 = x;
				}

				const isOscillating = extrema.length >= 4;
				for (const pt of extrema) {
					if (isOscillating) {
						if (pt.x >= this.settings.defaultXMin && pt.x <= this.settings.defaultXMax) {
							interestY.push(pt.y);
						}
					} else {
						interestX.push(pt.x);
						interestY.push(pt.y);
					}
				}
			}
		}

		for (const px of interestX) {
			if (px < xMin) xMin = this.roundOutward(px * 1.15, 5, "down");
			if (px > xMax) xMax = this.roundOutward(px * 1.15, 5, "up");
		}

		for (const py of interestY) {
			if (py < yMin) yMin = this.roundOutward(py * 1.18, 5, "down");
			if (py > yMax) yMax = this.roundOutward(py * 1.18, 5, "up");
		}

		return { xMin, xMax, yMin, yMax };
	}

	private roundOutward(val: number, step: number, dir: "up" | "down"): number {
		return dir === "up" ? Math.ceil(val / step) * step : Math.floor(val / step) * step;
	}

	private formatTickLabel(val: number): string {
		if (val < 0) return `\u2212${Math.abs(val)}`;
		return String(val);
	}

	private safeEval(fn: EvalFunction, scope: Record<string, number>): number | null {
		const fast = fn as FastEvalFunction;
		let pointFallback = false;
		if (fast.real) {
			try {
				const v = fast.real(scope);
				return Number.isFinite(v) ? v : null;
			} catch (err) {
				// A variable is not a plain number here (complex, function, undefined):
				// the complex evaluator or mathjs from now on, so the result and any error match
				// mathjs. At a point where mathjs would pass through a complex number (sqrt(x) at
				// x < 0 under abs, a sequence with complex values): the same for this point only.
				if (err === NATIVE_FALLBACK) fast.real = undefined;
				else if (err === POINT_FALLBACK) pointFallback = true;
				else return null;
			}
		}
		// Real points of a formula with complex steps (abs(zeta(x + y i))): the native complex
		// evaluator, which gives mathjs' values. Only a plain number counts, as with mathjs.
		if (!fast.real || pointFallback) {
			if (fast.complex === undefined) fast.complex = fast.makeComplex?.() ?? null;
			if (fast.complex) {
				try {
					const v = fast.complex(scope);
					return typeof v === "number" && Number.isFinite(v) ? v : null;
				} catch (err) {
					if (err === COMPLEX_FALLBACK) fast.complex = null;
					else if (err !== COMPLEX_POINT_FALLBACK) return null;
				}
			}
		}
		try {
			// Compiled formulas carry the block scope and the overrides themselves (bindScope).
			const res: unknown = fn.evaluate(scope);
			if (typeof res === "number" && Number.isFinite(res)) {
				return res;
			}
			return null;
		} catch {
			return null;
		}
	}

	/** Evaluates f at z = re + i·im. Returns null if mathjs throws or returns a non-number. */
	private safeEvalComplex(fn: EvalFunction, re: number, im: number): { re: number; im: number } | null {
		const fast = fn as FastEvalFunction;
		if (fast.complex === undefined) fast.complex = fast.makeComplex?.() ?? null;
		if (fast.complex) {
			try {
				return toComplexParts(fast.complex({ z: complexValue(re, im) }));
			} catch (err) {
				if (err === COMPLEX_FALLBACK) fast.complex = null;
				else if (err !== COMPLEX_POINT_FALLBACK) return null;
			}
		}
		try {
			return toComplexParts(fn.evaluate({ z: complexValue(re, im) }));
		} catch {
			return null;
		}
	}

	private complexImageCache: Map<string, string> = new Map();

	/**
	 * Set while drawing a frame of a running animation or slider drag that would be slow
	 * at full quality: raster images (heatmaps, regions, domain colorings) use `draftScale`
	 * of the resolution. The full-quality frame follows once the slider rests.
	 */
	private draftRender = false;
	private draftScale = 1;
	/** The block's `resolution:` option while it is drawn, else null (the setting applies). */
	private blockResolution: number | null = null;
	/** Time spent computing raster images in the current render (see renderPlot). */
	private rasterMs = 0;

	/** Resolution of raster images: pixels per SVG unit (the plot area is 920 units wide). */
	private rasterQuality(): number {
		const wanted = this.blockResolution ?? (this.settings.complexQuality || 0.5);
		const q = Math.max(MIN_RESOLUTION, Math.min(MAX_RESOLUTION, wanted));
		return this.draftRender ? q * this.draftScale : q;
	}

	/**
	 * Cells across the plot for implicit curves and contours: `perUnit` cells per image pixel
	 * (at the default resolution 0.5, 320 for curves and 200 for contours), within limits.
	 */
	private gridCells(perUnit: number, min: number, max: number): number {
		return Math.round(Math.min(max, Math.max(min, perUnit * this.rasterQuality())));
	}

	/**
	 * Renders the domain coloring of f over `bounds` into a PNG data URL.
	 * Pixels are sampled at their centres. Results are cached so theme switches
	 * and re-renders of the same block do not re-evaluate f.
	 */
	private renderDomainColoring(
		item: ParsedItem,
		bounds: AxisBounds,
		pixelWidth: number,
		pixelHeight: number
	): string | null {
		if (!item.fn) return null;
		const style = item.complexStyle ?? this.settings.complexStyle;
		const key = [
			item.rawLabel,
			item.ctxKey ?? "",
			style,
			this.settings.logIsBase10,
			bounds.xMin,
			bounds.xMax,
			bounds.yMin,
			bounds.yMax,
			pixelWidth,
			pixelHeight,
		].join("|");
		const cached = this.complexImageCache.get(key);
		if (cached) return cached;

		const canvas = createEl("canvas");
		canvas.width = pixelWidth;
		canvas.height = pixelHeight;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		const image = ctx.createImageData(pixelWidth, pixelHeight);
		const data = image.data;
		const xSpan = bounds.xMax - bounds.xMin;
		const ySpan = bounds.yMax - bounds.yMin;

		for (let row = 0; row < pixelHeight; row++) {
			const im = bounds.yMax - ((row + 0.5) / pixelHeight) * ySpan;
			for (let col = 0; col < pixelWidth; col++) {
				const re = bounds.xMin + ((col + 0.5) / pixelWidth) * xSpan;
				const w = this.safeEvalComplex(item.fn, re, im);
				const [r, g, b, a] = w ? domainColor(w.re, w.im, style) : [0, 0, 0, 0];
				const o = (row * pixelWidth + col) * 4;
				data[o] = r;
				data[o + 1] = g;
				data[o + 2] = b;
				data[o + 3] = a;
			}
		}
		ctx.putImageData(image, 0, 0);
		const url = canvas.toDataURL("image/png");

		if (this.complexImageCache.size >= COMPLEX_CACHE_LIMIT) {
			for (const oldest of this.complexImageCache.keys()) {
				this.complexImageCache.delete(oldest);
				break;
			}
		}
		this.complexImageCache.set(key, url);
		return url;
	}

	// ---------------------------------------------------------------------------------------
	// New plot kinds: sampling and drawing helpers
	// ---------------------------------------------------------------------------------------

	/** Short human-readable number: 6 significant digits, exponent form for very large/small values. */
	private formatValue(v: number): string {
		if (!Number.isFinite(v)) return String(v);
		const a = Math.abs(v);
		const s = a !== 0 && (a >= 1e6 || a < 1e-4) ? v.toExponential(3) : String(Number(v.toPrecision(6)));
		return s.replace(/^-/, "−");
	}

	/** Samples F(x, y) on a grid covering the window, at roughly `cells` cells across. */
	private sampleField(fn: EvalFunction, bounds: AxisBounds, plotHeight: number, cells: number) {
		const nx = cells;
		const ny = Math.max(8, Math.round((cells * plotHeight) / PLOT_WIDTH));
		const F = (x: number, y: number) => this.safeEval(fn, { x, y }) ?? NaN;
		const grid = sampleGrid(F, bounds.xMin, bounds.xMax, bounds.yMin, bounds.yMax, nx, ny);
		const dx = (bounds.xMax - bounds.xMin) / nx;
		const dy = (bounds.yMax - bounds.yMin) / ny;
		/** Level set F = level as polylines in plane coordinates. */
		const trace = (level: number): Array<Array<[number, number]>> =>
			marchingSquares(grid, level, (gi, gj) => F(bounds.xMin + gi * dx, bounds.yMin + gj * dy) - level).map(
				(line: Polyline) =>
					line.map(([gi, gj]) => [bounds.xMin + gi * dx, bounds.yMin + gj * dy] as [number, number])
			);
		return { grid, trace };
	}

	private polylinePath(
		pts: Array<[number, number]>,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		return pts
			.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${toSvgX(x).toFixed(2)} ${toSvgY(y).toFixed(2)}`)
			.join(" ");
	}

	/** Path for arrows (shaft plus an open V head), in SVG coordinates. */
	private arrowsPath(
		arrows: Arrow[],
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const parts: string[] = [];
		for (const a of arrows) {
			const x0 = toSvgX(a.x0);
			const y0 = toSvgY(a.y0);
			const x1 = toSvgX(a.x1);
			const y1 = toSvgY(a.y1);
			parts.push(`M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)}`);
			parts.push(this.arrowHead(x0, y0, x1, y1));
		}
		return parts.join(" ");
	}

	/** Open arrowhead at (x1, y1) pointing away from (x0, y0), SVG coordinates. */
	private arrowHead(x0: number, y0: number, x1: number, y1: number, maxSize = 7): string {
		const len = Math.hypot(x1 - x0, y1 - y0);
		if (len < 1e-9) return "";
		const size = Math.min(maxSize, 0.4 * len + 2);
		const ux = (x1 - x0) / len;
		const uy = (y1 - y0) / len;
		const ax = x1 - size * (ux * 0.87 - uy * 0.5);
		const ay = y1 - size * (uy * 0.87 + ux * 0.5);
		const bx = x1 - size * (ux * 0.87 + uy * 0.5);
		const by = y1 - size * (uy * 0.87 - ux * 0.5);
		return `M ${ax.toFixed(1)} ${ay.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)}`;
	}

	private planeField(item: ParsedItem): PlaneField {
		const p = item.fn as EvalFunction;
		const q = item.fn2 as EvalFunction;
		return (x, y) => [this.safeEval(p, { x, y }) ?? NaN, this.safeEval(q, { x, y }) ?? NaN];
	}

	/** Cells across for arrow grids; rows follow from the plot's aspect ratio so cells are square. */
	private arrowGrid(plotHeight: number): { cols: number; rows: number } {
		const cols = 24;
		return { cols, rows: Math.max(4, Math.round((cols * plotHeight) / PLOT_WIDTH)) };
	}

	/** Images of grid lines Re z = c and Im z = c under f, as polylines in the w-plane. */
	private conformalGridLines(item: ParsedItem): {
		horizontal: Array<Array<[number, number] | null>>;
		vertical: Array<Array<[number, number] | null>>;
	} {
		const src = item.gridSource as AxisBounds;
		const n = item.gridLines ?? 10;
		const samples = 400;
		const fn = item.fn as EvalFunction;
		const at = (re: number, im: number): [number, number] | null => {
			const w = this.safeEvalComplex(fn, re, im);
			return w && Number.isFinite(w.re) && Number.isFinite(w.im) ? [w.re, w.im] : null;
		};
		const horizontal: Array<Array<[number, number] | null>> = [];
		const vertical: Array<Array<[number, number] | null>> = [];
		for (let k = 0; k <= n; k++) {
			const c = src.yMin + ((src.yMax - src.yMin) * k) / n;
			const line: Array<[number, number] | null> = [];
			for (let i = 0; i <= samples; i++) line.push(at(src.xMin + ((src.xMax - src.xMin) * i) / samples, c));
			horizontal.push(line);
			const d = src.xMin + ((src.xMax - src.xMin) * k) / n;
			const vline: Array<[number, number] | null> = [];
			for (let i = 0; i <= samples; i++) vline.push(at(d, src.yMin + ((src.yMax - src.yMin) * i) / samples));
			vertical.push(vline);
		}
		return { horizontal, vertical };
	}

	/** Path through sampled points with pen-ups at gaps and at jumps across branch cuts or poles. */
	private brokenPath(
		pts: Array<[number, number] | null>,
		bounds: AxisBounds,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const jump = 0.5 * Math.hypot(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin);
		const parts: string[] = [];
		let prev: [number, number] | null = null;
		for (const p of pts) {
			if (!p) {
				prev = null;
				continue;
			}
			const pen = prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < jump ? "L" : "M";
			parts.push(`${pen} ${toSvgX(p[0]).toFixed(2)} ${toSvgY(p[1]).toFixed(2)}`);
			prev = p;
		}
		return parts.join(" ");
	}

	/** Window for blocks with conformal grids: the image of the grid, padded, clipped to |w| ≤ 50. */
	private computeGridBounds(items: ParsedItem[]): AxisBounds {
		const xs: number[] = [];
		const ys: number[] = [];
		for (const item of items) {
			if (item.kind === "cgrid") {
				const { horizontal, vertical } = this.conformalGridLines(item);
				for (const line of [...horizontal, ...vertical]) {
					for (const p of line) {
						if (p && Math.abs(p[0]) <= 50 && Math.abs(p[1]) <= 50) {
							xs.push(p[0]);
							ys.push(p[1]);
						}
					}
				}
			} else if (item.kind === "point" && item.point) {
				xs.push(item.point.x);
				ys.push(item.point.y);
			}
		}
		if (xs.length === 0) return { ...COMPLEX_DEFAULT_BOUNDS };
		let xMin = Math.min(...xs);
		let xMax = Math.max(...xs);
		let yMin = Math.min(...ys);
		let yMax = Math.max(...ys);
		const span = Math.max(xMax - xMin, yMax - yMin, 1e-6);
		const pad = 0.08 * span;
		xMin -= pad;
		xMax += pad;
		yMin -= pad;
		yMax += pad;
		// Keep the image from becoming a thin sliver: at least 1/3 as tall as wide.
		const minH = (xMax - xMin) / 3;
		if (yMax - yMin < minH) {
			const mid = (yMax + yMin) / 2;
			yMin = mid - minH / 2;
			yMax = mid + minH / 2;
		}
		return { xMin, xMax, yMin, yMax };
	}

	/**
	 * Colormap from a `colors:` value: a name (`magma`) or two or more colors joined by
	 * `..` (`blue..white..red`, `#000..#f80`), spread evenly from low to high values.
	 */
	private parseColormap(spec: string, isDark: boolean): RGB[] {
		const value = spec.trim();
		if (isColormapName(value.toLowerCase())) return COLORMAPS[value.toLowerCase()];
		const parts = value.split("..").map((c) => c.trim());
		if (parts.length < 2 || parts.some((c) => !c)) {
			throw new Error(`colors: give a colormap name or colors joined by .. (like blue..white..red)`);
		}
		return parts.map((c) => {
			const css = this.resolveColor(c, 0, isDark);
			if (!CSS.supports("color", css)) throw new Error(`colors: unknown color "${c}"`);
			return this.cssColorToRgb(css);
		});
	}

	/** RGB of any CSS color, via a 1×1 canvas. */
	private cssColorToRgb(color: string): [number, number, number] {
		const canvas = createEl("canvas");
		canvas.width = 1;
		canvas.height = 1;
		try {
			const c = canvas.getContext("2d");
			if (!c) return [128, 128, 128];
			c.fillStyle = color;
			c.fillRect(0, 0, 1, 1);
			const d = c.getImageData(0, 0, 1, 1).data;
			return [d[0], d[1], d[2]];
		} catch {
			return [128, 128, 128];
		}
	}

	private rasterCache: Map<string, { url: string; lo?: number; hi?: number }> = new Map();

	/** Renders an image into a cached PNG data URL; `fill` writes the RGBA bytes (row-major, zero = transparent). */
	private rasterFill(
		key: string,
		width: number,
		height: number,
		fill: (data: Uint8ClampedArray) => void,
		meta: { lo?: number; hi?: number } = {}
	): { url: string; lo?: number; hi?: number } | null {
		const cached = this.rasterCache.get(key);
		if (cached) return cached;
		const canvas = createEl("canvas");
		canvas.width = width;
		canvas.height = height;
		const c = canvas.getContext("2d");
		if (!c) return null;
		const image = c.createImageData(width, height);
		fill(image.data);
		c.putImageData(image, 0, 0);
		const entry = { url: canvas.toDataURL("image/png"), ...meta };
		if (this.rasterCache.size >= COMPLEX_CACHE_LIMIT) {
			for (const oldest of this.rasterCache.keys()) {
				this.rasterCache.delete(oldest);
				break;
			}
		}
		this.rasterCache.set(key, entry);
		return entry;
	}

	private rasterKey(kind: string, item: ParsedItem, bounds: AxisBounds, w: number, h: number, extra = ""): string {
		return [kind, item.rawLabel, item.ctxKey ?? "", item.color, bounds.xMin, bounds.xMax, bounds.yMin, bounds.yMax, w, h, this.settings.logIsBase10, extra].join("|");
	}

	/**
	 * Heatmap of F(x, y). Colors come from the item's colormap (viridis by default) over
	 * its fixed range, or else the 2nd–98th percentile (or min–max) of the values.
	 */
	private renderHeatmap(item: ParsedItem, bounds: AxisBounds, w: number, h: number) {
		const coloring = this.heatColoring(item);
		const key = this.rasterKey(
			"heat",
			item,
			bounds,
			w,
			h,
			[coloring.stops.join(";"), coloring.lo, coloring.hi, coloring.full].join("/")
		);
		const cached = this.rasterCache.get(key);
		if (cached) return cached;
		const fn = item.fn as EvalFunction;
		const values = new Float64Array(w * h);
		// One scope object for all pixels; safeEval only reads it.
		const scope = { x: 0, y: 0 };
		for (let row = 0; row < h; row++) {
			scope.y = bounds.yMax - ((row + 0.5) / h) * (bounds.yMax - bounds.yMin);
			for (let col = 0; col < w; col++) {
				scope.x = bounds.xMin + ((col + 0.5) / w) * (bounds.xMax - bounds.xMin);
				values[row * w + col] = this.safeEval(fn, scope) ?? NaN;
			}
		}
		const range = heatRange(values, coloring);
		if (!range) return null;
		const [lo, hi] = range;
		const lut = colormapLut(coloring.stops);
		const top = lut.length / 3 - 1;
		const scale = top / (hi - lo);
		return this.rasterFill(
			key,
			w,
			h,
			(data) => {
				for (let i = 0, o = 0; i < values.length; i++, o += 4) {
					const v = values[i];
					if (!Number.isFinite(v)) continue;
					const k = 3 * Math.max(0, Math.min(top, Math.round((v - lo) * scale)));
					data[o] = lut[k];
					data[o + 1] = lut[k + 1];
					data[o + 2] = lut[k + 2];
					data[o + 3] = 255;
				}
			},
			{ lo, hi }
		);
	}

	private heatColoring(item: ParsedItem): HeatColoring {
		return item.heat ?? { stops: COLORMAPS[this.settings.heatmapColormap] ?? COLORMAPS.viridis };
	}

	/** Translucent fill of the region where the inequality holds. */
	private renderRegion(item: ParsedItem, bounds: AxisBounds, w: number, h: number, isDark: boolean) {
		const key = this.rasterKey("region", item, bounds, w, h, String(isDark));
		const cached = this.rasterCache.get(key);
		if (cached) return cached;
		const fn = item.fn as EvalFunction;
		const [r, g, b] = this.cssColorToRgb(item.color);
		const alpha = isDark ? 70 : 56;
		const rel = item.relation;
		const inside =
			rel === "<" ? (v: number) => v < 0 : rel === "<=" ? (v: number) => v <= 0 : rel === ">" ? (v: number) => v > 0 : (v: number) => v >= 0;
		return this.rasterFill(key, w, h, (data) => {
			// One scope object for all pixels; safeEval only reads it.
			const scope = { x: 0, y: 0 };
			for (let row = 0, o = 0; row < h; row++) {
				scope.y = bounds.yMax - ((row + 0.5) / h) * (bounds.yMax - bounds.yMin);
				for (let col = 0; col < w; col++, o += 4) {
					scope.x = bounds.xMin + ((col + 0.5) / w) * (bounds.xMax - bounds.xMin);
					const v = this.safeEval(fn, scope);
					if (v === null || !inside(v)) continue;
					data[o] = r;
					data[o + 1] = g;
					data[o + 2] = b;
					data[o + 3] = alpha;
				}
			}
		});
	}

	private async copySvg(svg: SVGSVGElement) {
		try {
			await navigator.clipboard.writeText(new XMLSerializer().serializeToString(this.exportableSvg(svg)));
			new Notice("Plot MD: SVG copied to the clipboard");
		} catch (err) {
			new Notice(`Plot MD: could not copy SVG (${(err as Error).message})`);
		}
	}

	/** Rasterises the plot at 2× and copies it as a PNG, on the note's background color. */
	private async copyPng(svg: SVGSVGElement, svgHeight: number, isDark: boolean) {
		try {
			const source = new XMLSerializer().serializeToString(this.exportableSvg(svg));
			const img = new Image();
			await new Promise<void>((resolve, reject) => {
				img.onload = () => resolve();
				img.onerror = () => reject(new Error("the SVG could not be rasterised"));
				img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
			});
			const scale = 2;
			const canvas = createEl("canvas");
			canvas.width = SVG_WIDTH * scale;
			canvas.height = svgHeight * scale;
			const c = canvas.getContext("2d");
			if (!c) throw new Error("no canvas");
			const bg =
				getComputedStyle(document.body).getPropertyValue("--background-primary").trim() ||
				(isDark ? "#1e1e1e" : "#ffffff");
			c.fillStyle = bg;
			c.fillRect(0, 0, canvas.width, canvas.height);
			c.drawImage(img, 0, 0, canvas.width, canvas.height);
			const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
			if (!blob) throw new Error("PNG encoding failed");
			await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
			new Notice("Plot MD: PNG copied to the clipboard");
		} catch (err) {
			new Notice(`Plot MD: could not copy PNG (${(err as Error).message})`);
		}
	}

	/**
	 * Draws implicit curves, inequality boundaries, contours, vector fields, phase portraits and
	 * conformal grids. Returns false for kinds handled elsewhere.
	 */
	private drawExtraItem(
		item: ParsedItem,
		group: SVGGElement,
		g: {
			ns: string;
			bounds: AxisBounds;
			plotHeight: number;
			toSvgX: (mx: number) => number;
			toSvgY: (my: number) => number;
			dashArray: string | null;
			haloColor: string;
			dotGroup: SVGGElement;
			logY: boolean;
		}
	): boolean {
		const { ns, bounds, plotHeight, toSvgX, toSvgY, haloColor } = g;
		const stroke = (d: string, width: number, opts: { dash?: string | null; opacity?: number; color?: string } = {}) => {
			if (!d) return null;
			const path = document.createElementNS(ns, "path");
			path.setAttribute("d", d);
			path.setAttribute("fill", "none");
			path.setAttribute("stroke", opts.color ?? item.color);
			path.setAttribute("stroke-width", String(width));
			path.setAttribute("stroke-linecap", "round");
			path.setAttribute("stroke-linejoin", "round");
			if (opts.dash) path.setAttribute("stroke-dasharray", opts.dash);
			if (opts.opacity !== undefined) path.setAttribute("stroke-opacity", String(opts.opacity));
			group.appendChild(path);
			return path;
		};
		const width = this.settings.strokeWidth;

		switch (item.kind) {
			case "implicit":
			case "inequality": {
				if (!item.fn) return true;
				const { trace } = this.sampleField(item.fn, bounds, plotHeight, this.gridCells(640, 120, 1000));
				const lines = trace(0);
				const dash = this.getDashArray(item.lineStyle, width);
				stroke(
					lines.map((l) => this.polylinePath(l, toSvgX, toSvgY)).join(" "),
					item.kind === "inequality" ? width * 0.8 : width,
					{ dash }
				);
				// Label at the right-most point of the curve.
				let best: [number, number] | null = null;
				for (const l of lines) for (const p of l) if (!best || p[0] > best[0]) best = p;
				if (best) item.labelHint = { x: toSvgX(best[0]) - 10, y: toSvgY(best[1]) - 10, anchor: "end" };
				return true;
			}
			case "contour": {
				if (!item.fn) return true;
				const { grid, trace } = this.sampleField(item.fn, bounds, plotHeight, this.gridCells(400, 80, 700));
				const levels = item.levels ?? niceLevels(grid.values, 10);
				for (const level of levels) {
					const lines = trace(level);
					if (lines.length === 0) continue;
					stroke(lines.map((l) => this.polylinePath(l, toSvgX, toSvgY)).join(" "), 1.6, {
						dash: this.getDashArray(item.lineStyle, 1.6),
					});
					// Level label a third of the way along the longest piece (the middle of a symmetric
					// curve often sits on an axis, on top of the tick numbers).
					const longest = lines.reduce((a, b) => (b.length > a.length ? b : a));
					if (longest.length < 12) continue;
					const [lx, ly] = longest[Math.floor(longest.length / 3)];
					const text = document.createElementNS(ns, "text");
					text.setAttribute("x", toSvgX(lx).toFixed(1));
					text.setAttribute("y", (toSvgY(ly) + 5).toFixed(1));
					text.setAttribute("text-anchor", "middle");
					text.setAttribute("fill", item.color);
					text.setAttribute("stroke", haloColor);
					text.setAttribute("stroke-width", "4");
					text.setAttribute("paint-order", "stroke fill");
					text.setAttribute("font-family", TIKZ_FONT_FAMILY);
					text.setAttribute("font-size", "14");
					text.textContent = this.formatValue(level);
					group.appendChild(text);
				}
				return true;
			}
			case "heatmap":
				return true; // raster drawn underneath
			case "vfield": {
				if (!item.fn || !item.fn2) return true;
				const { cols, rows } = this.arrowGrid(plotHeight);
				const arrows = fieldArrows(this.planeField(item), bounds, cols, rows, item.unitArrows === true);
				stroke(this.arrowsPath(arrows, toSvgX, toSvgY), 1.7);
				return true;
			}
			case "phase": {
				if (!item.fn || !item.fn2) return true;
				const field = this.planeField(item);
				if (item.odeField) {
					const { cols, rows } = this.arrowGrid(plotHeight);
					const arrows = fieldArrows(field, bounds, cols, rows, true, 0.6);
					stroke(this.arrowsPath(arrows, toSvgX, toSvgY), 1.4, { opacity: 0.55 });
				}
				for (const s of item.phaseStarts ?? []) {
					const fwd = traceOrbit(field, s.x, s.y, 1, bounds, 0.003);
					const bwd = traceOrbit(field, s.x, s.y, -1, bounds, 0.003);
					const orbit = bwd.slice(1).reverse().concat(fwd);
					stroke(this.polylinePath(orbit, toSvgX, toSvgY), width, { dash: g.dashArray });
					// Arrowhead showing the direction of time, partway along the forward orbit.
					if (fwd.length > 8) {
						const k = Math.min(fwd.length - 2, Math.max(4, Math.floor(fwd.length * 0.35)));
						const [ax, ay] = fwd[k - 3];
						const [bx, by] = fwd[k];
						stroke(this.arrowHead(toSvgX(ax), toSvgY(ay), toSvgX(bx), toSvgY(by), 11), width);
					}
					const dot = document.createElementNS(ns, "circle");
					dot.setAttribute("cx", toSvgX(s.x).toFixed(1));
					dot.setAttribute("cy", toSvgY(s.y).toFixed(1));
					dot.setAttribute("r", String(width * 1.5));
					dot.setAttribute("fill", item.color);
					dot.setAttribute("stroke", haloColor);
					dot.setAttribute("stroke-width", "1.5");
					group.appendChild(dot);
				}
				return true;
			}
			case "cgrid": {
				if (!item.fn) return true;
				const { horizontal, vertical } = this.conformalGridLines(item);
				stroke(horizontal.map((l) => this.brokenPath(l, bounds, toSvgX, toSvgY)).join(" "), 1.6);
				stroke(vertical.map((l) => this.brokenPath(l, bounds, toSvgX, toSvgY)).join(" "), 1.6, {
					color: item.secondColor,
				});
				return true;
			}
			case "marks": {
				if (!item.markFinder) return true;
				const inWindow = (p: MarkedPoint) =>
					Number.isFinite(p.y) && p.y >= bounds.yMin && p.y <= bounds.yMax && (!g.logY || p.y > 0);
				const pts = item.markFinder(bounds.xMin, bounds.xMax).filter(inWindow);
				for (const p of pts) {
					const dot = document.createElementNS(ns, "circle");
					dot.setAttribute("cx", toSvgX(p.x).toFixed(1));
					dot.setAttribute("cy", toSvgY(p.y).toFixed(1));
					dot.setAttribute("r", String(width * 1.7));
					dot.setAttribute("fill", item.color);
					dot.setAttribute("stroke", haloColor);
					dot.setAttribute("stroke-width", "1.5");
					g.dotGroup.appendChild(dot);
				}
				// Coordinates next to each point, unless there are too many to read.
				item.pointLabels =
					item.showCoords !== false && pts.length <= 12
						? pts.map((p) => ({
								x: p.x,
								y: p.y,
								text: `(${formatCoordinate(p.x)}, ${formatCoordinate(p.y)})`,
							}))
						: [];
				return true;
			}
			default:
				return false;
		}
	}

	private getNiceStep(span: number, targetTicks: number): number {
		const raw = span / targetTicks;
		const mag = Math.pow(10, Math.floor(Math.log10(raw)));
		const norm = raw / mag;
		if (norm <= 1.5) return 1 * mag;
		if (norm <= 3) return 2 * mag;
		if (norm <= 7) return 5 * mag;
		return 10 * mag;
	}

	private buildSvgElement(
		items: ParsedItem[],
		bounds: AxisBounds,
		isDark: boolean,
		layout: Layout,
		complexItem: ParsedItem | null,
		axes: AxisOptions = defaultAxisOptions()
	): SVGSVGElement {
		const { svgHeight, plotBottom, plotHeight } = layout;
		// "complexMode" styles axes for an opaque image underneath: domain colorings and heatmaps.
		const complexMode = complexItem !== null || items.some((it) => it.kind === "heatmap");
		const imaginaryAxis = complexItem !== null || layout.imaginaryTicks === true;
		const ns = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(ns, "svg");
		svg.setAttribute("viewBox", `0 0 ${SVG_WIDTH} ${svgHeight}`);
		svg.setAttribute("width", String(SVG_WIDTH));
		svg.setAttribute("height", String(svgHeight));
		svg.setAttribute("xmlns", ns);
		svg.classList.add("qp-svg");

		const axisColor = isDark ? "#d4d4d8" : "#333333";
		// Over a domain-colored image, opaque gray grid lines look muddy; use a translucent overlay.
		const gridColor = complexMode
			? isDark
				? "rgba(0, 0, 0, 0.28)"
				: "rgba(255, 255, 255, 0.45)"
			: isDark
				? "#333842"
				: "#d4d4d4";
		const haloColor = isDark ? "#1e1e22" : "#ffffff";

		// Log axes map log10 of the value linearly; values ≤ 0 land far outside (clipped).
		const lx0 = Math.log10(bounds.xMin);
		const lx1 = Math.log10(bounds.xMax);
		const ly0 = Math.log10(bounds.yMin);
		const ly1 = Math.log10(bounds.yMax);
		const toSvgX = axes.logX
			? (mx: number) =>
					mx > 0 ? PLOT_LEFT + ((Math.log10(mx) - lx0) / (lx1 - lx0)) * PLOT_WIDTH : PLOT_LEFT - 10000
			: (mx: number) => PLOT_LEFT + ((mx - bounds.xMin) / (bounds.xMax - bounds.xMin)) * PLOT_WIDTH;
		const toSvgY = axes.logY
			? (my: number) =>
					my > 0 ? PLOT_TOP + ((ly1 - Math.log10(my)) / (ly1 - ly0)) * plotHeight : plotBottom + 10000
			: (my: number) => PLOT_TOP + ((bounds.yMax - my) / (bounds.yMax - bounds.yMin)) * plotHeight;

		const originX = Math.max(PLOT_LEFT, Math.min(PLOT_RIGHT, toSvgX(0)));
		const originY = Math.max(PLOT_TOP + 12, Math.min(plotBottom - 12, toSvgY(0)));

		// Tick numbers sit on top of the colored image in complex mode, so give them a halo.
		const haloTickLabel = (el: SVGElement) => {
			if (!complexMode) return;
			el.setAttribute("stroke", haloColor);
			el.setAttribute("stroke-width", "4");
			el.setAttribute("stroke-linejoin", "round");
			el.setAttribute("paint-order", "stroke fill");
		};

		const clipId = `qp-clip-${Math.random().toString(36).slice(2, 9)}`;
		const defs = document.createElementNS(ns, "defs");
		const clipPath = document.createElementNS(ns, "clipPath");
		clipPath.setAttribute("id", clipId);
		const clipRect = document.createElementNS(ns, "rect");
		clipRect.setAttribute("x", String(PLOT_LEFT));
		clipRect.setAttribute("y", String(PLOT_TOP - 6));
		clipRect.setAttribute("width", String(PLOT_WIDTH));
		clipRect.setAttribute("height", String(svgHeight - (PLOT_TOP - 6)));
		clipPath.appendChild(clipRect);
		defs.appendChild(clipPath);
		svg.appendChild(defs);

		// 0. Domain coloring of f(z), drawn underneath everything else.
		if (complexItem) {
			const quality = this.rasterQuality();
			const pixelWidth = Math.max(16, Math.round(PLOT_WIDTH * quality));
			const pixelHeight = Math.max(16, Math.round(plotHeight * quality));
			const t0 = performance.now();
			const url = this.renderDomainColoring(complexItem, bounds, pixelWidth, pixelHeight);
			this.rasterMs += performance.now() - t0;
			if (url) {
				const img = document.createElementNS(ns, "image");
				img.setAttribute("x", String(PLOT_LEFT));
				img.setAttribute("y", String(PLOT_TOP));
				img.setAttribute("width", String(PLOT_WIDTH));
				img.setAttribute("height", String(plotHeight));
				img.setAttribute("preserveAspectRatio", "none");
				img.setAttribute("href", url);
				img.classList.add("qp-domain-coloring");
				svg.appendChild(img);
			}
		}

		// 0b. Heatmaps and inequality regions: raster images under the axes.
		const heatmaps: Array<{ item: ParsedItem; lo: number; hi: number }> = [];
		{
			const quality = this.rasterQuality();
			const pw = Math.max(16, Math.round(PLOT_WIDTH * quality));
			const ph = Math.max(16, Math.round(plotHeight * quality));
			for (const item of items) {
				let entry: { url: string; lo?: number; hi?: number } | null = null;
				const t0 = performance.now();
				if (item.kind === "heatmap" && item.fn) entry = this.renderHeatmap(item, bounds, pw, ph);
				else if (item.kind === "inequality" && item.fn) {
					entry = this.renderRegion(item, bounds, pw, ph, isDark);
				}
				this.rasterMs += performance.now() - t0;
				if (!entry) continue;
				const img = document.createElementNS(ns, "image");
				img.setAttribute("x", String(PLOT_LEFT));
				img.setAttribute("y", String(PLOT_TOP));
				img.setAttribute("width", String(PLOT_WIDTH));
				img.setAttribute("height", String(plotHeight));
				img.setAttribute("preserveAspectRatio", "none");
				img.setAttribute("href", entry.url);
				// Crisp edges for regions; smooth for heatmaps.
				if (item.kind === "inequality") img.setAttribute("image-rendering", "optimizeSpeed");
				svg.appendChild(img);
				if (item.kind === "heatmap" && entry.lo !== undefined && entry.hi !== undefined) {
					heatmaps.push({ item, lo: entry.lo, hi: entry.hi });
				}
			}
		}

		const xStep = this.getNiceStep(bounds.xMax - bounds.xMin, 6);
		const linearTicks = (lo: number, hi: number, step: number): Tick[] => {
			const out: Tick[] = [];
			// Counted by index and rounded, so 3 · 0.2 shows as 0.6 (not 0.6000000000000001)
			// and a narrow window far from 0 can't stall a running sum. 0 is labelled at the origin.
			const last = Math.floor(hi / step + 1e-9);
			for (let k = Math.ceil(lo / step - 1e-9); k <= last && out.length < 100; k++) {
				if (k === 0) continue;
				const t = Number((k * step).toPrecision(12));
				out.push({ value: t, label: this.formatTickLabel(t) });
			}
			return out;
		};
		const xTicks: Tick[] = (
			axes.logX
				? logTicks(bounds.xMin, bounds.xMax)
				: axes.piX
					? piTicks(bounds.xMin, bounds.xMax)
					: linearTicks(bounds.xMin, bounds.xMax, xStep)
		).filter((t) => toSvgX(t.value) > PLOT_LEFT + 18 && toSvgX(t.value) < PLOT_RIGHT - 18);

		// 1. Gridlines
		const gridGroup = document.createElementNS(ns, "g");
		for (const tick of xTicks) {
			const px = toSvgX(tick.value);
			const line = document.createElementNS(ns, "line");
			line.setAttribute("x1", px.toFixed(1));
			line.setAttribute("y1", "10");
			line.setAttribute("x2", px.toFixed(1));
			line.setAttribute("y2", String(complexMode || axes.logY ? plotBottom : svgHeight));
			line.setAttribute("stroke", gridColor);
			line.setAttribute("stroke-width", "1.1");
			if (tick.minor) line.setAttribute("stroke-opacity", "0.45");
			gridGroup.appendChild(line);
		}

		const yExpanded =
			bounds.yMin < this.settings.defaultYMin || bounds.yMax > this.settings.defaultYMax;
		const yTicks: Tick[] = [];
		if (yExpanded || complexMode || layout.forceYTicks || axes.logY || axes.piY) {
			// Complex plots use equal scales on both axes, so aim for the same tick density per
			// pixel as the real axis, with at least a few ticks on short imaginary axes.
			const yStep = axes.equalAspect
				? xStep
				: imaginaryAxis
					? this.getNiceStep(
							bounds.yMax - bounds.yMin,
							Math.max(3, Math.round((6 * plotHeight) / PLOT_WIDTH))
						)
					: this.getNiceStep(bounds.yMax - bounds.yMin, 5);
			const candidates = axes.logY
				? logTicks(bounds.yMin, bounds.yMax)
				: axes.piY
					? piTicks(bounds.yMin, bounds.yMax, 5)
					: linearTicks(bounds.yMin, bounds.yMax, yStep);
			for (const t of candidates) {
				const py = toSvgY(t.value);
				if (py > PLOT_TOP + 16 && py < plotBottom - 10) {
					yTicks.push(t);
					const hline = document.createElementNS(ns, "line");
					hline.setAttribute("x1", String(PLOT_LEFT));
					hline.setAttribute("y1", py.toFixed(1));
					hline.setAttribute("x2", String(PLOT_RIGHT));
					hline.setAttribute("y2", py.toFixed(1));
					hline.setAttribute("stroke", gridColor);
					hline.setAttribute("stroke-width", "1");
					hline.setAttribute("stroke-dasharray", "3, 3");
					if (t.minor) hline.setAttribute("stroke-opacity", "0.45");
					gridGroup.appendChild(hline);
				}
			}
		}
		if (!axes.hideGrid) svg.appendChild(gridGroup);

		// 2. Shaded Areas / Sets
		const areaGroup = document.createElementNS(ns, "g");
		areaGroup.setAttribute("clip-path", `url(#${clipId})`);
		for (const item of items) {
			if (item.kind === "area" && item.fn && item.areaRange) {
				const d = this.buildAreaPath(item.fn, item.fn2, item.areaRange, toSvgX, toSvgY);
				if (d) {
					const areaPath = document.createElementNS(ns, "path");
					areaPath.setAttribute("d", d);
					areaPath.setAttribute("fill", item.color);
					areaPath.setAttribute("fill-opacity", isDark ? "0.24" : "0.18");
					areaPath.setAttribute("stroke", item.color);
					areaPath.setAttribute("stroke-width", "1.4");
					areaPath.setAttribute("stroke-opacity", "0.75");
					areaGroup.appendChild(areaPath);
				}
			} else if (item.kind === "riemann" && item.riemannPieces) {
				const base0 = toSvgY(0);
				const d = item.riemannPieces
					.map(
						(p) =>
							`M ${toSvgX(p.x0).toFixed(2)} ${base0.toFixed(2)} L ${toSvgX(p.x0).toFixed(2)} ${toSvgY(p.h0).toFixed(2)} ` +
							`L ${toSvgX(p.x1).toFixed(2)} ${toSvgY(p.h1).toFixed(2)} L ${toSvgX(p.x1).toFixed(2)} ${base0.toFixed(2)} Z`
					)
					.join(" ");
				const rects = document.createElementNS(ns, "path");
				rects.setAttribute("d", d);
				rects.setAttribute("fill", item.color);
				rects.setAttribute("fill-opacity", isDark ? "0.24" : "0.18");
				rects.setAttribute("stroke", item.color);
				rects.setAttribute("stroke-width", "1.3");
				rects.setAttribute("stroke-linejoin", "round");
				areaGroup.appendChild(rects);
				// Label above the tallest piece near the middle.
				const mid = item.riemannPieces[Math.floor(item.riemannPieces.length / 2)];
				if (mid) {
					const top = Math.max(mid.h0, mid.h1, 0);
					item.labelHint = {
						x: toSvgX((mid.x0 + mid.x1) / 2),
						y: toSvgY(top) - 10,
						anchor: "middle",
					};
				}
			}
		}
		svg.appendChild(areaGroup);

		// 3. Axes, Ticks, Arrowheads, and TikZ-Style Numbers
		const axesGroup = document.createElementNS(ns, "g");
		// x- and y-axis parts go into their own groups, so `axes: x|y|off` can drop either.
		const xAxisGroup = document.createElementNS(ns, "g");
		const yAxisGroup = document.createElementNS(ns, "g");

		const xAxis = document.createElementNS(ns, "line");
		xAxis.setAttribute("x1", String(PLOT_LEFT));
		xAxis.setAttribute("y1", originY.toFixed(1));
		xAxis.setAttribute("x2", String(PLOT_RIGHT));
		xAxis.setAttribute("y2", originY.toFixed(1));
		xAxis.setAttribute("stroke", axisColor);
		xAxis.setAttribute("stroke-width", "1.6");
		xAxisGroup.appendChild(xAxis);

		const xArrow = document.createElementNS(ns, "polygon");
		xArrow.setAttribute(
			"points",
			`${PLOT_RIGHT + 8},${originY.toFixed(1)} ${PLOT_RIGHT - 5},${(originY - 5.5).toFixed(1)} ${PLOT_RIGHT - 5},${(originY + 5.5).toFixed(1)}`
		);
		xArrow.setAttribute("fill", axisColor);
		xAxisGroup.appendChild(xArrow);

		const yAxis = document.createElementNS(ns, "line");
		yAxis.setAttribute("x1", originX.toFixed(1));
		yAxis.setAttribute("y1", String(svgHeight));
		yAxis.setAttribute("x2", originX.toFixed(1));
		yAxis.setAttribute("y2", "20");
		yAxis.setAttribute("stroke", axisColor);
		yAxis.setAttribute("stroke-width", "1.6");
		yAxisGroup.appendChild(yAxis);

		const yArrow = document.createElementNS(ns, "polygon");
		yArrow.setAttribute(
			"points",
			`${originX.toFixed(1)},11 ${(originX - 5.5).toFixed(1)},24 ${(originX + 5.5).toFixed(1)},24`
		);
		yArrow.setAttribute("fill", axisColor);
		yAxisGroup.appendChild(yArrow);

		for (const tick of xTicks) {
			if (tick.minor) continue;
			const px = toSvgX(tick.value);

			const tickMark = document.createElementNS(ns, "line");
			tickMark.setAttribute("x1", px.toFixed(1));
			tickMark.setAttribute("y1", (originY - 6).toFixed(1));
			tickMark.setAttribute("x2", px.toFixed(1));
			tickMark.setAttribute("y2", (originY + 6).toFixed(1));
			tickMark.setAttribute("stroke", axisColor);
			tickMark.setAttribute("stroke-width", "1.6");
			xAxisGroup.appendChild(tickMark);

			const label = document.createElementNS(ns, "text");
			label.setAttribute("x", px.toFixed(1));
			label.setAttribute("y", (originY + 28).toFixed(1));
			label.setAttribute("text-anchor", "middle");
			label.setAttribute("fill", axisColor);
			label.setAttribute("font-family", TIKZ_FONT_FAMILY);
			label.setAttribute("font-size", "20");
			label.textContent = tick.label;
			haloTickLabel(label);
			xAxisGroup.appendChild(label);
		}

		for (const tick of yTicks) {
			if (tick.minor) continue;
			const py = toSvgY(tick.value);

			const tickMark = document.createElementNS(ns, "line");
			tickMark.setAttribute("x1", (originX - 5).toFixed(1));
			tickMark.setAttribute("y1", py.toFixed(1));
			tickMark.setAttribute("x2", (originX + 5).toFixed(1));
			tickMark.setAttribute("y2", py.toFixed(1));
			tickMark.setAttribute("stroke", axisColor);
			tickMark.setAttribute("stroke-width", "1.5");
			yAxisGroup.appendChild(tickMark);

			// With a log x-axis the y-axis sits at the left edge: put the numbers inside.
			const inside = (axes.logX || axes.logY) && originX < PLOT_LEFT + 30;
			const label = document.createElementNS(ns, "text");
			label.setAttribute("x", (inside ? originX + 10 : originX - 10).toFixed(1));
			label.setAttribute("y", (py + 6).toFixed(1));
			label.setAttribute("text-anchor", inside ? "start" : "end");
			label.setAttribute("fill", axisColor);
			label.setAttribute("font-family", TIKZ_FONT_FAMILY);
			label.setAttribute("font-size", "17");
			label.textContent = imaginaryAxis ? formatImaginaryTick(tick.value) : tick.label;
			haloTickLabel(label);
			yAxisGroup.appendChild(label);
		}

		if (
			!axes.hideXAxis &&
			!axes.hideYAxis &&
			!axes.logX &&
			!axes.logY &&
			bounds.xMin < 0 && bounds.xMax > 0 && bounds.yMin < 0 && bounds.yMax > 0) {
			const zeroLabel = document.createElementNS(ns, "text");
			zeroLabel.setAttribute("x", (originX - 10).toFixed(1));
			zeroLabel.setAttribute("y", (originY + 26).toFixed(1));
			zeroLabel.setAttribute("text-anchor", "end");
			zeroLabel.setAttribute("fill", axisColor);
			zeroLabel.setAttribute("font-family", TIKZ_FONT_FAMILY);
			zeroLabel.setAttribute("font-size", "20");
			zeroLabel.textContent = "0";
			haloTickLabel(zeroLabel);
			axesGroup.appendChild(zeroLabel);
		}

		if (!axes.hideXAxis) axesGroup.appendChild(xAxisGroup);
		if (!axes.hideYAxis) axesGroup.appendChild(yAxisGroup);
		svg.appendChild(axesGroup);

		// 4. Plotted Curves, Points, and Asymptotes
		const plotGroup = document.createElementNS(ns, "g");
		plotGroup.setAttribute("clip-path", `url(#${clipId})`);
		// Dots on top of all curves (jumps, holes, found points).
		const dotGroup = document.createElementNS(ns, "g");
		dotGroup.setAttribute("clip-path", `url(#${clipId})`);

		for (const item of items) {
			const dashArray = this.getDashArray(item.lineStyle, this.settings.strokeWidth);

			if (
				this.drawExtraItem(item, plotGroup, {
					ns,
					bounds,
					plotHeight,
					toSvgX,
					toSvgY,
					dashArray,
					haloColor,
					dotGroup,
					logY: axes.logY,
				})
			) {
				// drawn by drawExtraItem
			} else if (item.kind === "ode" && item.fn) {
				if (item.odeField) {
					const field = document.createElementNS(ns, "path");
					field.setAttribute(
						"d",
						this.buildSlopeFieldPath(item.fn, bounds, plotHeight, toSvgX, toSvgY)
					);
					field.setAttribute("fill", "none");
					field.setAttribute("stroke", item.color);
					field.setAttribute("stroke-width", "1.5");
					field.setAttribute("stroke-opacity", "0.55");
					field.setAttribute("stroke-linecap", "round");
					field.classList.add("qp-slope-field");
					plotGroup.appendChild(field);
				}
				item.odeCurves = this.solveOdeItem(item, bounds);
				for (const curve of item.odeCurves) {
					if (curve.xs.length < 2) continue;
					const path = document.createElementNS(ns, "path");
					path.setAttribute("d", this.curveToPath(curve, toSvgX, toSvgY));
					path.setAttribute("fill", "none");
					path.setAttribute("stroke", item.color);
					path.setAttribute("stroke-width", String(this.settings.strokeWidth));
					path.setAttribute("stroke-linecap", "round");
					path.setAttribute("stroke-linejoin", "round");
					if (dashArray) path.setAttribute("stroke-dasharray", dashArray);
					plotGroup.appendChild(path);
				}
				// Mark each initial point.
				for (const s of item.odeStarts ?? []) {
					const dot = document.createElementNS(ns, "circle");
					dot.setAttribute("cx", toSvgX(s.x0).toFixed(1));
					dot.setAttribute("cy", toSvgY(s.y0).toFixed(1));
					dot.setAttribute("r", String(this.settings.strokeWidth * 1.5));
					dot.setAttribute("fill", item.color);
					dot.setAttribute("stroke", haloColor);
					dot.setAttribute("stroke-width", "1.5");
					plotGroup.appendChild(dot);
				}
			} else if (item.kind === "function" && item.fn) {
				// Jumps, holes and poles: break the curve there and mark them.
				let breaks: number[] = [];
				if (item.discontinuityHints && this.settings.markDiscontinuities && !axes.logX && !axes.logY) {
					const fn = item.fn;
					const f = (x: number) => this.safeEval(fn, { x }) ?? NaN;
					const found = findDiscontinuities(
						f,
						bounds.xMin,
						bounds.xMax,
						bounds.yMax - bounds.yMin,
						item.discontinuityHints(bounds.xMin, bounds.xMax)
					);
					breaks = found.map((d) => d.x);
					this.drawDiscontinuities(found, item, plotGroup, dotGroup, { bounds, toSvgX, toSvgY, haloColor, svgHeight });
				}
				const d = this.sampleFunctionPath(item.fn, bounds, toSvgX, toSvgY, {
					logX: axes.logX,
					logY: axes.logY,
					breaks,
				});
				if (d) {
					const path = document.createElementNS(ns, "path");
					path.setAttribute("d", d);
					path.setAttribute("fill", "none");
					path.setAttribute("stroke", item.color);
					path.setAttribute("stroke-width", String(this.settings.strokeWidth));
					path.setAttribute("stroke-linecap", "round");
					path.setAttribute("stroke-linejoin", "round");
					if (dashArray) path.setAttribute("stroke-dasharray", dashArray);
					plotGroup.appendChild(path);
				}
			} else if (
				item.kind === "parametric" &&
				item.paramX &&
				item.paramY &&
				item.paramRange
			) {
				const d = this.sampleParametricPath(
					item.paramX,
					item.paramY,
					item.paramRange,
					toSvgX,
					toSvgY
				);
				if (d) {
					const path = document.createElementNS(ns, "path");
					path.setAttribute("d", d);
					path.setAttribute("fill", "none");
					path.setAttribute("stroke", item.color);
					path.setAttribute("stroke-width", String(this.settings.strokeWidth));
					path.setAttribute("stroke-linecap", "round");
					path.setAttribute("stroke-linejoin", "round");
					if (dashArray) path.setAttribute("stroke-dasharray", dashArray);
					plotGroup.appendChild(path);
				}
			} else if (item.kind === "vline" && item.vlineX !== undefined) {
				const px = toSvgX(item.vlineX);
				const vline = document.createElementNS(ns, "line");
				vline.setAttribute("x1", px.toFixed(1));
				vline.setAttribute("y1", "10");
				vline.setAttribute("x2", px.toFixed(1));
				vline.setAttribute("y2", String(svgHeight));
				vline.setAttribute("stroke", item.color);
				vline.setAttribute("stroke-width", String(this.settings.strokeWidth * 0.8));
				if (dashArray) vline.setAttribute("stroke-dasharray", dashArray);
				plotGroup.appendChild(vline);
			} else if (item.kind === "point" && item.point) {
				const circle = document.createElementNS(ns, "circle");
				circle.setAttribute("cx", toSvgX(item.point.x).toFixed(1));
				circle.setAttribute("cy", toSvgY(item.point.y).toFixed(1));
				circle.setAttribute("r", String(this.settings.strokeWidth * 1.7));
				circle.setAttribute("fill", item.color);
				if (complexMode) {
					// Keep marked zeros/poles visible on top of the colored background.
					circle.setAttribute("stroke", haloColor);
					circle.setAttribute("stroke-width", "1.5");
				}
				plotGroup.appendChild(circle);
			}
		}

		// Marker dots (tangent points, Taylor centres).
		for (const item of items) {
			for (const m of item.markers ?? []) {
				const dot = document.createElementNS(ns, "circle");
				dot.setAttribute("cx", toSvgX(m.x).toFixed(1));
				dot.setAttribute("cy", toSvgY(m.y).toFixed(1));
				dot.setAttribute("r", String(this.settings.strokeWidth * 1.5));
				dot.setAttribute("fill", item.color);
				dot.setAttribute("stroke", haloColor);
				dot.setAttribute("stroke-width", "1.5");
				plotGroup.appendChild(dot);
			}
		}

		svg.appendChild(plotGroup);
		if (dotGroup.childNodes.length > 0) svg.appendChild(dotGroup);

		// Color bar for the first heatmap: its colormap with its value range.
		if (heatmaps.length > 0) {
			const { lo, hi } = heatmaps[0];
			const stops = this.heatColoring(heatmaps[0].item).stops;
			const gradId = `qp-colormap-${Math.random().toString(36).slice(2, 9)}`;
			const grad = document.createElementNS(ns, "linearGradient");
			grad.setAttribute("id", gradId);
			grad.setAttribute("x1", "0");
			grad.setAttribute("y1", "1");
			grad.setAttribute("x2", "0");
			grad.setAttribute("y2", "0");
			const n = Math.max(1, stops.length - 1);
			for (let k = 0; k <= n; k++) {
				const [r, g, b] = colorAt(stops, k / n);
				const stop = document.createElementNS(ns, "stop");
				stop.setAttribute("offset", String(k / n));
				stop.setAttribute("stop-color", `rgb(${r}, ${g}, ${b})`);
				grad.appendChild(stop);
			}
			defs.appendChild(grad);
			const barH = Math.min(140, plotHeight - 40);
			const barX = PLOT_RIGHT - 30;
			const barY = PLOT_TOP + 14;
			const bar = document.createElementNS(ns, "rect");
			bar.setAttribute("x", String(barX));
			bar.setAttribute("y", String(barY));
			bar.setAttribute("width", "12");
			bar.setAttribute("height", String(barH));
			bar.setAttribute("fill", `url(#${gradId})`);
			bar.setAttribute("stroke", haloColor);
			bar.setAttribute("stroke-width", "1.5");
			svg.appendChild(bar);
			for (const [val, y] of [
				[hi, barY + 6],
				[lo, barY + barH],
			] as Array<[number, number]>) {
				const t = document.createElementNS(ns, "text");
				t.setAttribute("x", String(barX - 6));
				t.setAttribute("y", String(y));
				t.setAttribute("text-anchor", "end");
				t.setAttribute("fill", axisColor);
				t.setAttribute("font-family", TIKZ_FONT_FAMILY);
				t.setAttribute("font-size", "15");
				t.setAttribute("stroke", haloColor);
				t.setAttribute("stroke-width", "4");
				t.setAttribute("paint-order", "stroke fill");
				t.textContent = this.formatValue(val);
				svg.appendChild(t);
			}
		}

		// 5. Smart In-SVG Callout Labels
		const labelGroup = document.createElementNS(ns, "g");
		const placedBoxes: LabelBox[] = [];

		// Axis labels at the ends of the axes.
		if (axes.xLabel && !axes.hideXAxis) {
			const x = PLOT_RIGHT - 4;
			const y = originY - 12;
			labelGroup.appendChild(
				this.svgLabel(axes.xLabel, x, y, "end", { color: axisColor, halo: haloColor, size: 19 })
			);
			placedBoxes.push(this.makeLabelBox(x, y, visibleLength(axes.xLabel) * 10 + 10, 22, "end"));
		}
		if (axes.yLabel && !axes.hideYAxis) {
			const x = originX + 14;
			const y = PLOT_TOP + 14;
			labelGroup.appendChild(
				this.svgLabel(axes.yLabel, x, y, "start", { color: axisColor, halo: haloColor, size: 19 })
			);
			placedBoxes.push(this.makeLabelBox(x, y, visibleLength(axes.yLabel) * 10 + 10, 22, "start"));
		}

		// Text lines and labels with at: (x, y): exactly at their point, before the labels that
		// look for a free spot. Left out while the point is outside the plot area, so a moving
		// text leaves at the edge instead of covering the tick numbers.
		for (const item of items) {
			if (!item.label || !item.labelAt) continue;
			const sx = toSvgX(item.labelAt.x);
			const sy = toSvgY(item.labelAt.y);
			if (!(sx >= PLOT_LEFT - 1 && sx <= PLOT_RIGHT + 1 && sy >= PLOT_TOP - 1 && sy <= plotBottom + 1)) continue;
			const size = 20;
			const gap = 7;
			const side = item.labelSides;
			const anchor = side?.h === "left" ? "end" : side?.h === "right" ? "start" : "middle";
			const x = side?.h === "left" ? sx - gap : side?.h === "right" ? sx + gap : sx;
			const middle = side?.v === "above" ? sy - gap - size / 2 : side?.v === "below" ? sy + gap + size / 2 : sy;
			// Baseline of the text whose middle is at `middle`.
			const y = middle + size * 0.35;
			placedBoxes.push(this.makeLabelBox(x, y, Math.max(12, visibleLength(item.label) * 10 + 10), 22, anchor));
			const isText = item.kind === "text";
			labelGroup.appendChild(
				this.svgLabel(item.label, x, y, anchor, {
					color: isText && !item.explicitColor ? axisColor : item.color,
					halo: haloColor,
					size,
					weight: isText ? undefined : "500",
				})
			);
		}

		// Coordinates of found points (roots, extrema, ...), right above each point.
		const labelledPoints = new Set<string>();
		for (const item of items) {
			for (const p of item.pointLabels ?? []) {
				const sx = toSvgX(p.x);
				const sy = toSvgY(p.y);
				// A root that is also an inflection point gets one label.
				const key = `${p.text}@${sx.toFixed(0)},${sy.toFixed(0)}`;
				if (labelledPoints.has(key)) continue;
				labelledPoints.add(key);
				const w = p.text.length * 8.4 + 6;
				const nearRight = sx > PLOT_RIGHT - w - 10;
				const anchor = nearRight ? "end" : "start";
				const x = nearRight ? sx - 8 : sx + 8;
				// Try a few spots; skip the label if all of them are taken.
				for (const y of [sy - 10, sy + 24, sy - 30, sy + 44]) {
					if (y < PLOT_TOP + 14 || y > svgHeight - 4) continue;
					const box = this.makeLabelBox(x, y, w, 18, anchor);
					if (placedBoxes.some((b) => this.boxesOverlap(b, box))) continue;
					placedBoxes.push(box);
					labelGroup.appendChild(
						this.svgLabel(p.text, x, y, anchor, { color: item.color, halo: haloColor, size: 15, haloWidth: 4 })
					);
					break;
				}
			}
		}

		for (const item of items) {
			if (!item.label || item.labelAt || item.kind === "text") continue;
			const candidate = this.computeLabelPlacement(item, bounds, toSvgX, toSvgY, {
				x: axes.logX,
				y: axes.logY,
				plotHeight,
			});
			if (!candidate) continue;

			const estWidth = Math.max(28, visibleLength(item.label) * 10 + 10);
			const estHeight = 22;

			let x = candidate.x;
			let anchor = candidate.anchor;
			if (anchor === "start" && x + estWidth > PLOT_RIGHT - 4) {
				anchor = "end";
				x = Math.max(PLOT_LEFT + estWidth + 4, x - 14);
			} else if (anchor === "end" && x - estWidth < PLOT_LEFT + 4) {
				anchor = "start";
				x = Math.min(PLOT_RIGHT - estWidth - 4, x + 14);
			}

			let y = Math.max(PLOT_TOP + 20, Math.min(svgHeight - 8, candidate.y));
			const nudges = [0, -24, 24, -48, 48, -72, 72];
			for (const dy of nudges) {
				const testY = y + dy;
				if (testY < PLOT_TOP + 18 || testY > svgHeight - 6) continue;
				const box = this.makeLabelBox(x, testY, estWidth, estHeight, anchor);
				if (!placedBoxes.some((b) => this.boxesOverlap(b, box))) {
					y = testY;
					placedBoxes.push(box);
					break;
				}
			}

			labelGroup.appendChild(
				this.svgLabel(item.label, x, y, anchor, { color: item.color, halo: haloColor, size: 20, weight: "500" })
			);
		}

		svg.appendChild(labelGroup);
		return svg;
	}

	private computeLabelPlacement(
		item: ParsedItem,
		bounds: AxisBounds,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number,
		log?: { x: boolean; y: boolean; plotHeight: number }
	): LabelCandidate | null {
		const xSpan = bounds.xMax - bounds.xMin;
		const ySpan = bounds.yMax - bounds.yMin;

		if (item.kind === "point" && item.point) {
			const sx = toSvgX(item.point.x);
			const sy = toSvgY(item.point.y);
			const nearRight = sx > PLOT_RIGHT - 120;
			const nearTop = sy < PLOT_TOP + 28;
			return {
				x: nearRight ? sx - 10 : sx + 10,
				y: nearTop ? sy + 20 : sy - 8,
				anchor: nearRight ? "end" : "start",
			};
		}

		if (item.kind === "vline" && item.vlineX !== undefined) {
			const sx = toSvgX(item.vlineX);
			if (sx < PLOT_LEFT || sx > PLOT_RIGHT) return null;
			const nearRight = sx > PLOT_RIGHT - 120;
			return {
				x: nearRight ? sx - 8 : sx + 8,
				y: PLOT_TOP + 24,
				anchor: nearRight ? "end" : "start",
			};
		}

		if (item.kind === "area" && item.fn && item.areaRange) {
			const [a, b] = item.areaRange;
			const midX = (a + b) / 2;
			const y1 = this.safeEval(item.fn, { x: midX });
			if (y1 === null) return null;
			const y2 = item.fn2 ? this.safeEval(item.fn2, { x: midX }) ?? 0 : 0;
			const midY = (y1 + y2) / 2;
			return {
				x: toSvgX(midX),
				y: toSvgY(midY) + 6,
				anchor: "middle",
			};
		}

		if (item.kind === "parametric" && item.paramX && item.paramY && item.paramRange) {
			const [t0, t1] = item.paramRange;
			const steps = 250;
			let bestScore = -Infinity;
			let bestSx = 0;
			let bestSy = 0;

			for (let i = 0; i <= steps; i++) {
				const t = t0 + ((t1 - t0) * i) / steps;
				const px = this.safeEval(item.paramX, { t });
				const py = this.safeEval(item.paramY, { t });
				if (px === null || py === null) continue;
				if (px < bounds.xMin + xSpan * 0.05 || px > bounds.xMax - xSpan * 0.08) continue;
				if (py < bounds.yMin + ySpan * 0.08 || py > bounds.yMax - ySpan * 0.08) continue;

				const sx = toSvgX(px);
				const sy = toSvgY(py);
				const score = sx - 0.35 * sy;
				if (score > bestScore) {
					bestScore = score;
					bestSx = sx;
					bestSy = sy;
				}
			}

			if (bestScore === -Infinity) return null;
			return {
				x: bestSx + 8,
				y: bestSy - 6,
				anchor: "start",
			};
		}

		if (item.labelHint) return item.labelHint;

		if (item.kind === "function" && item.markers?.length && item.labelAtX === undefined) {
			// Tangents and Taylor polynomials: label near their marked point.
			const m = item.markers[0];
			return { x: toSvgX(m.x) + 10, y: toSvgY(m.y) - 12, anchor: "start" };
		}

		if (item.kind === "ode") {
			// Label the first solution near the right edge, or the field's centre if there is none.
			const curve = item.odeCurves?.find((c) => c.xs.length > 1);
			if (!curve) {
				return { x: PLOT_LEFT + PLOT_WIDTH / 2, y: PLOT_TOP + 24, anchor: "middle" };
			}
			const yLow = bounds.yMin + ySpan * 0.1;
			const yHigh = bounds.yMax - ySpan * 0.1;
			const xLimit = item.labelAtX ?? bounds.xMax - xSpan * 0.06;
			for (let i = curve.xs.length - 1; i >= 0; i--) {
				const x = curve.xs[i];
				const y = curve.ys[i];
				if (x > xLimit || y < yLow || y > yHigh) continue;
				const sx = toSvgX(x);
				const nearRightEdge = sx > PLOT_RIGHT - 100;
				return { x: nearRightEdge ? sx - 10 : sx + 8, y: toSvgY(y) - 8, anchor: nearRightEdge ? "end" : "start" };
			}
			return null;
		}

		if (item.kind === "function" && item.fn) {
			if (item.labelAtX !== undefined) {
				const y = this.safeEval(item.fn, { x: item.labelAtX });
				if (y !== null) {
					return {
						x: toSvgX(item.labelAtX) + 8,
						y: toSvgY(y) - 8,
						anchor: "start",
					};
				}
			}

			if (log && (log.x || log.y)) {
				// Log axes: search from the right in screen coordinates, so "inside the window"
				// means the same on every decade.
				const top = PLOT_TOP + 0.1 * log.plotHeight;
				const bottom = PLOT_TOP + 0.9 * log.plotHeight;
				for (let i = 0; i <= 500; i++) {
					const sx = PLOT_RIGHT - 0.06 * PLOT_WIDTH - (0.88 * PLOT_WIDTH * i) / 500;
					const frac = (sx - PLOT_LEFT) / PLOT_WIDTH;
					const x = log.x
						? bounds.xMin * Math.pow(bounds.xMax / bounds.xMin, frac)
						: bounds.xMin + frac * xSpan;
					const y = this.safeEval(item.fn, { x });
					if (y === null || (log.y && y <= 0)) continue;
					const sy = toSvgY(y);
					if (sy < top || sy > bottom) continue;
					return { x: sx - 10, y: sy - 10, anchor: "end" };
				}
				return null;
			}

			const rightLimit = bounds.xMax - xSpan * 0.06;
			const leftLimit = bounds.xMin + xSpan * 0.06;
			const yLow = bounds.yMin + ySpan * 0.1;
			const yHigh = bounds.yMax - ySpan * 0.1;
			const steps = 500;
			const dx = (rightLimit - leftLimit) / steps;

			for (let i = 0; i <= steps; i++) {
				const x = rightLimit - i * dx;
				const y = this.safeEval(item.fn, { x });
				if (y === null || y < yLow || y > yHigh) continue;

				if (Math.abs(y) < ySpan * 0.04 && i < steps - 15) continue;

				const sx = toSvgX(x);
				const sy = toSvgY(y);
				const prevY = this.safeEval(item.fn, { x: x - dx });
				const risingOnScreen = prevY !== null && toSvgY(prevY) > sy;

				const nearRightEdge = sx > PLOT_RIGHT - 100;
				return {
					x: nearRightEdge ? sx - 10 : sx + 8,
					y: risingOnScreen ? sy + 16 : sy - 8,
					anchor: nearRightEdge ? "end" : "start",
				};
			}
		}

		return null;
	}

	private makeLabelBox(
		x: number,
		y: number,
		width: number,
		height: number,
		anchor: "start" | "middle" | "end"
	): LabelBox {
		const left = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
		return {
			left: left - 4,
			right: left + width + 4,
			top: y - height + 2,
			bottom: y + 4,
		};
	}

	private boxesOverlap(a: LabelBox, b: LabelBox): boolean {
		return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
	}

	private buildAreaPath(
		fn1: EvalFunction,
		fn2: EvalFunction | undefined,
		range: [number, number],
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const [a, b] = range;
		const steps = 400;
		const topPts: string[] = [];
		const bottomPts: string[] = [];

		for (let i = 0; i <= steps; i++) {
			const x = a + ((b - a) * i) / steps;
			const y1 = this.safeEval(fn1, { x });
			if (y1 === null) continue;
			const sx = toSvgX(x).toFixed(2);
			topPts.push(`${sx} ${toSvgY(y1).toFixed(2)}`);

			if (fn2) {
				const y2 = this.safeEval(fn2, { x });
				if (y2 !== null) {
					bottomPts.push(`${sx} ${toSvgY(y2).toFixed(2)}`);
				}
			}
		}

		if (topPts.length < 2) return "";

		if (fn2 && bottomPts.length >= 2) {
			bottomPts.reverse();
			return `M ${topPts.join(" L ")} L ${bottomPts.join(" L ")} Z`;
		} else {
			const zeroY = toSvgY(0).toFixed(2);
			const startX = toSvgX(a).toFixed(2);
			const endX = toSvgX(b).toFixed(2);
			return `M ${startX} ${zeroY} L ${topPts.join(" L ")} L ${endX} ${zeroY} Z`;
		}
	}

	private sampleParametricPath(
		paramX: EvalFunction,
		paramY: EvalFunction,
		range: [number, number],
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number
	): string {
		const [t0, t1] = range;
		const steps = 1000;
		const segments: string[] = [];
		let penDown = false;

		for (let i = 0; i <= steps; i++) {
			const t = t0 + ((t1 - t0) * i) / steps;
			const x = this.safeEval(paramX, { t });
			const y = this.safeEval(paramY, { t });
			if (x === null || y === null) {
				penDown = false;
				continue;
			}
			const sx = toSvgX(x).toFixed(2);
			const sy = toSvgY(y).toFixed(2);
			segments.push(penDown ? `L ${sx} ${sy}` : `M ${sx} ${sy}`);
			penDown = true;
		}
		return segments.join(" ");
	}

	private sampleFunctionPath(
		fn: EvalFunction,
		bounds: AxisBounds,
		toSvgX: (mx: number) => number,
		toSvgY: (my: number) => number,
		opts: { logX?: boolean; logY?: boolean; breaks?: number[] } = {}
	): string {
		const samples = 2400;
		const logX = opts.logX === true;
		const logY = opts.logY === true;
		// Work in axis units: log10 of the value on a log axis, so pens and jumps behave the same.
		const T = (v: number): number | null => (logY ? (v > 0 ? Math.log10(v) : null) : v);
		const yLo = logY ? Math.log10(bounds.yMin) : bounds.yMin;
		const yHi = logY ? Math.log10(bounds.yMax) : bounds.yMax;
		const svgY = (t: number) => toSvgY(logY ? Math.pow(10, t) : t);
		const xSpan = bounds.xMax - bounds.xMin;
		const ySpan = yHi - yLo;
		const dx = xSpan / samples;
		const lx0 = Math.log10(bounds.xMin);
		const dlx = (Math.log10(bounds.xMax) - lx0) / samples;
		const xAt = (i: number) => (logX ? Math.pow(10, lx0 + i * dlx) : bounds.xMin + i * dx);
		const padY = ySpan * 0.1;
		const clampT = (t: number) => Math.max(yLo - ySpan * 0.3, Math.min(yHi + ySpan * 0.3, t));
		const evalT = (x: number) => {
			const v = this.safeEval(fn, { x });
			return v === null ? null : T(v);
		};
		const breaks = [...(opts.breaks ?? [])].sort((a, b) => a - b);
		let bi = 0;

		const segments: string[] = [];
		let penDown = false;
		let prevY: number | null = null;
		let prevInBounds = false;
		// Set right after a discontinuity: the previous point is just right of it, not a sample.
		let prevXOverride: number | null = null;

		for (let i = 0; i <= samples; i++) {
			const x = xAt(i);

			// Crossing a discontinuity: end the curve just left of it and restart just right of it,
			// instead of joining the two sides with a steep line.
			while (bi < breaks.length && breaks[bi] <= x) {
				const b = breaks[bi++];
				if (i === 0) continue;
				const eps = 1e-9 * xSpan;
				const yl = evalT(b - eps);
				if (penDown && yl !== null) {
					segments.push(`L ${toSvgX(b - eps).toFixed(2)} ${svgY(clampT(yl)).toFixed(2)}`);
				}
				penDown = false;
				const yr = evalT(b + eps);
				prevY = yr;
				prevInBounds = yr !== null && yr >= yLo - padY && yr <= yHi + padY;
				prevXOverride = b + eps;
				if (yr !== null && prevInBounds) {
					segments.push(`M ${toSvgX(b + eps).toFixed(2)} ${svgY(yr).toFixed(2)}`);
					penDown = true;
				}
			}

			const y = evalT(x);

			if (y === null) {
				penDown = false;
				prevY = null;
				prevXOverride = null;
				continue;
			}

			const inBounds = y >= yLo - padY && y <= yHi + padY;
			const isJump = prevXOverride === null && prevY !== null && Math.abs(y - prevY) > ySpan * 1.15;

			if (isJump) {
				penDown = false;
			}

			if (inBounds) {
				const sx = toSvgX(x).toFixed(2);
				const sy = svgY(y).toFixed(2);

				if (!penDown) {
					if (prevY !== null && !isJump && !prevInBounds) {
						const prevX = prevXOverride ?? (logX ? xAt(i - 1) : x - dx);
						const prevSx = toSvgX(prevX).toFixed(2);
						const prevSy = svgY(clampT(prevY)).toFixed(2);
						segments.push(`M ${prevSx} ${prevSy} L ${sx} ${sy}`);
					} else {
						segments.push(`M ${sx} ${sy}`);
					}
					penDown = true;
				} else {
					segments.push(`L ${sx} ${sy}`);
				}
			} else {
				if (penDown && !isJump) {
					const sx = toSvgX(x).toFixed(2);
					const sy = svgY(clampT(y)).toFixed(2);
					segments.push(`L ${sx} ${sy}`);
				}
				penDown = false;
			}

			prevY = y;
			prevInBounds = inBounds;
			prevXOverride = null;
		}

		return segments.join(" ");
	}

	/** Dashed lines at poles; open and filled dots at jumps, holes and removable points. */
	private drawDiscontinuities(
		found: ReturnType<typeof findDiscontinuities>,
		item: ParsedItem,
		lineGroup: SVGGElement,
		dotGroup: SVGGElement,
		g: {
			bounds: AxisBounds;
			toSvgX: (mx: number) => number;
			toSvgY: (my: number) => number;
			haloColor: string;
			svgHeight: number;
		}
	) {
		const ns = "http://www.w3.org/2000/svg";
		const w = this.settings.strokeWidth;
		const visible = (y: number | undefined): y is number =>
			y !== undefined && y >= g.bounds.yMin && y <= g.bounds.yMax;
		const dot = (x: number, y: number, open: boolean) => {
			const c = document.createElementNS(ns, "circle");
			c.setAttribute("cx", g.toSvgX(x).toFixed(1));
			c.setAttribute("cy", g.toSvgY(y).toFixed(1));
			c.setAttribute("r", String(w * 1.6));
			c.setAttribute("fill", open ? g.haloColor : item.color);
			c.setAttribute("stroke", item.color);
			c.setAttribute("stroke-width", open ? String(Math.max(1.5, w * 0.7)) : "0");
			c.classList.add(open ? "qp-open-dot" : "qp-filled-dot");
			dotGroup.appendChild(c);
		};
		const same = (a: number | undefined, b: number | undefined) =>
			a !== undefined && b !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
		for (const d of found) {
			if (d.kind === "asymptote") {
				const px = g.toSvgX(d.x).toFixed(1);
				const line = document.createElementNS(ns, "line");
				line.setAttribute("x1", px);
				line.setAttribute("y1", "10");
				line.setAttribute("x2", px);
				line.setAttribute("y2", String(g.svgHeight));
				line.setAttribute("stroke", item.color);
				line.setAttribute("stroke-width", "1.2");
				line.setAttribute("stroke-opacity", "0.55");
				line.setAttribute("stroke-dasharray", "6, 5");
				line.classList.add("qp-asymptote");
				lineGroup.appendChild(line);
				continue;
			}
			// Open dots where a limit is not attained, a filled dot at the actual value.
			const filled = d.value;
			const limits = same(d.left, d.right) ? [d.left] : [d.left, d.right];
			for (const lim of limits) {
				if (visible(lim) && !same(lim, filled)) dot(d.x, lim, true);
			}
			if (visible(filled)) dot(d.x, filled, false);
		}
	}

	private getDashArray(style: LineStyle, width: number): string | null {
		switch (style) {
			case "dashed":
				return `${width * 3.5}, ${width * 2.5}`;
			case "dotted":
				return `0.1, ${width * 2.4}`;
			case "dashdot":
				return `${width * 3.5}, ${width * 2}, 0.1, ${width * 2}`;
			case "solid":
			default:
				return null;
		}
	}
}

type SettingKey = keyof QuickPlotSettings;

/**
 * Every setting, described once. Obsidian 1.13+ renders these itself (and makes them searchable);
 * on older versions `display()` builds the same controls from this list.
 * The palettes are stored as arrays but edited as comma-separated text (see getControlValue).
 */
const SETTING_DEFINITIONS: SettingDefinition<SettingKey>[] = [
	{
		name: "Theme mode",
		desc: "Auto-detects Obsidian Dark/Light mode or locks to a chosen theme.",
		control: {
			type: "dropdown",
			key: "themeMode",
			options: {
				auto: "Auto-detect Obsidian theme",
				dark: "Dark mode (light gray axes)",
				light: "Light mode (charcoal axes)",
			},
		},
	},
	{
		name: "Auto-expand axes for extrema & points",
		desc: "Keeps [-15, 15] x [-5, 5] by default, but expands automatically if a vertex, local min/max, point, or set lies outside.",
		control: { type: "toggle", key: "autoExpandAxes" },
	},
	{
		name: "Dark mode color order",
		desc: "Comma-separated hex colors used in order (1st, 2nd, 3rd...) in Dark Mode.",
		control: { type: "text", key: "darkPalette" },
	},
	{
		name: "Light mode color order",
		desc: "Comma-separated hex colors used in order (1st, 2nd, 3rd...) in Light Mode.",
		control: { type: "text", key: "lightPalette" },
	},
	{
		name: "Default line style",
		desc: "Used when no style is specified in brackets.",
		control: {
			type: "dropdown",
			key: "defaultLineStyle",
			options: { solid: "Solid", dashed: "Dashed", dotted: "Dotted", dashdot: "Dash-dot" },
		},
	},
	{
		name: "Curve thickness (px)",
		desc: "Stroke width of plotted curves (default: 2.6).",
		control: { type: "slider", key: "strokeWidth", min: 1, max: 5, step: 0.2 },
	},
	{
		name: "Code block keyword",
		desc: "Fenced code block identifier (reload Obsidian after changing).",
		control: { type: "text", key: "codeBlockLanguage", placeholder: "plot" },
	},
	{
		name: "Interpret log(x) as base-10",
		desc: "Off: log(x) and ln(x) compute natural log. On: log(x) computes log10(x).",
		control: { type: "toggle", key: "logIsBase10" },
	},
	{
		name: "Complex plot style",
		desc: "Domain coloring for f(z) blocks. Bands: hue = arg, brightness bands per power of 2 of |f|. Plain: zeros black, poles white. Phase: hue only. Override per line with [bands], [plain] or [phase].",
		control: {
			type: "dropdown",
			key: "complexStyle",
			options: {
				bands: "Bands (enhanced phase portrait)",
				plain: "Plain (zeros black, poles white)",
				phase: "Phase only",
			},
		},
	},
	{
		name: "Heatmap colormap",
		desc: "Default colors for heatmap(f). Override per line with [magma], [colors: blue..white..red], and [reverse].",
		control: {
			type: "dropdown",
			key: "heatmapColormap",
			options: {
				viridis: "Viridis",
				plasma: "Plasma",
				magma: "Magma",
				inferno: "Inferno",
				cividis: "Cividis",
				turbo: "Turbo",
				coolwarm: "Coolwarm (diverging)",
				grayscale: "Grayscale",
			},
		},
	},
	{
		name: "Image resolution",
		desc: "Pixels per graph unit for heatmaps, shaded regions and complex plots f(z), and the detail of implicit curves and contours. 0.5 is the default; 1 is sharp on most screens; 2 suits high-resolution screens and Copy PNG. Higher is sharper but slower (2 computes 16 times as many pixels as 0.5). Override per block with resolution: low, medium, high, max or a number.",
		control: { type: "slider", key: "complexQuality", min: MIN_RESOLUTION, max: MAX_RESOLUTION, step: 0.1 },
	},
	{
		name: "Lower resolution while moving",
		desc: "While a slider moves or an animation plays, plots that are slow to draw use a lower image resolution and sharpen when the slider stops, so the motion stays smooth. Turn off to always draw at full resolution. Saved GIFs and videos always use full resolution.",
		control: { type: "toggle", key: "animationDrafts" },
	},
	{
		name: "Show legend below graph",
		desc: "Displays color-coded labels for each plotted item underneath the SVG.",
		control: { type: "toggle", key: "showLegend" },
	},
	{
		name: "Show hover coordinates",
		desc: "Displays live (x, y) cursor coordinates when hovering over a graph.",
		control: { type: "toggle", key: "showHoverCoords" },
	},
	{
		name: "Mark discontinuities",
		desc: "Draws vertical asymptotes as dashed lines, and holes and jumps as open and filled dots.",
		control: { type: "toggle", key: "markDiscontinuities" },
	},
	{
		name: "Show export buttons",
		desc: "Adds Copy SVG and Copy PNG buttons to the toolbar that appears when hovering over a graph.",
		control: { type: "toggle", key: "showExportButtons" },
	},
	{
		name: "Max graph width (px)",
		desc: "Set to 0 to span the full width of your note, or enter a fixed pixel cap.",
		control: { type: "number", key: "maxWidthPx", min: 0, placeholder: "0" },
	},
];

class QuickPlotSettingTab extends PluginSettingTab {
	plugin: QuickPlotPlugin;

	constructor(app: App, plugin: QuickPlotPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return SETTING_DEFINITIONS;
	}

	getControlValue(key: string): unknown {
		const value = this.plugin.settings[key as SettingKey];
		return Array.isArray(value) ? value.join(", ") : value;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		if (key === "darkPalette" || key === "lightPalette") {
			const colors = String(value)
				.split(",")
				.map((c) => c.trim())
				.filter(Boolean);
			if (colors.length === 0) return;
			settings[key] = colors;
		} else if (key === "codeBlockLanguage") {
			settings[key] = String(value).trim() || "plot";
		} else if (key === "maxWidthPx") {
			const num = Number(value);
			settings[key] = Number.isFinite(num) && num >= 0 ? num : 0;
		} else {
			settings[key] = value;
		}
		await this.plugin.saveSettings();
	}

	/** Fallback for Obsidian before 1.13, which doesn't call getSettingDefinitions(). */
	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		for (const def of SETTING_DEFINITIONS) {
			const control = def.control;
			if (!control) continue;
			const setting = new Setting(containerEl).setName(def.name);
			if (def.desc) setting.setDesc(def.desc);
			const current = this.getControlValue(control.key);
			const save = (value: unknown) => void this.setControlValue(control.key, value);
			switch (control.type) {
				case "toggle":
					setting.addToggle((toggle) => toggle.setValue(Boolean(current)).onChange(save));
					break;
				case "dropdown":
					setting.addDropdown((drop) =>
						drop.addOptions(control.options).setValue(String(current)).onChange(save)
					);
					break;
				case "slider":
					setting.addSlider((slider) =>
						slider.setLimits(control.min, control.max, control.step).setValue(Number(current)).onChange(save)
					);
					break;
				default:
					setting.addText((text) => {
						text.setValue(String(current)).onChange(save);
						if ("placeholder" in control && control.placeholder) text.setPlaceholder(control.placeholder);
					});
			}
		}
	}
}
