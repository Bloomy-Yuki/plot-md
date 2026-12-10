import { test } from "node:test";
import assert from "node:assert/strict";
import { findRoots, formatCoordinate } from "../src/analysis.ts";
import { logRange, logTicks, piTicks } from "../src/axes.ts";
import { colorAt, COLORMAPS, viridis } from "../src/colormap.ts";
import { solveOde } from "../src/ode.ts";

test("findRoots: f = 0 on a whole interval gives its ends, not every sample", () => {
	const roots = findRoots((x) => Math.max(0, x), -10, 10, { touching: true });
	assert.ok(roots.length <= 2, `${roots.length} roots`);
	const steps = findRoots((x) => Math.floor(x), -5, 5);
	assert.ok(steps.length <= 4, `${steps.length} roots`);
});

test("formatCoordinate keeps tiny coordinates", () => {
	assert.equal(formatCoordinate(5e-10), "5e-10");
	assert.equal(formatCoordinate(-7e-10), "−7e-10");
	assert.equal(formatCoordinate(2.0000000001), "2");
	assert.equal(formatCoordinate(1e-14), "0");
});

test("log axes: ticks inside one decade are labelled; ranges stay finite", () => {
	const ticks = logTicks(2, 8);
	assert.ok(ticks.some((t) => !t.minor && t.label), JSON.stringify(ticks));
	const [lo, hi] = logRange([1, 1.5e308, 1.5e308], [0.1, 100]);
	assert.ok(Number.isFinite(lo) && Number.isFinite(hi), `${lo} ${hi}`);
	assert.equal(piTicks(-1e9, 1e9).length, 0);
});

test("colormaps: NaN maps to the low end instead of throwing", () => {
	assert.deepEqual(colorAt(COLORMAPS.viridis, NaN), colorAt(COLORMAPS.viridis, 0));
	assert.deepEqual(viridis(NaN), viridis(0));
});

test("solveOde keeps the curve up to the right edge when x0 is right of the window", () => {
	const curve = solveOde(1, () => 0, { x0: 20, y0: 1, yp0: 0 }, { xMin: 0, xMax: 10, steps: 1000, yLo: -100, yHi: 100 });
	assert.ok(Math.max(...curve.xs) >= 10, String(Math.max(...curve.xs)));
	assert.ok(Math.min(...curve.xs) <= 0);
});
