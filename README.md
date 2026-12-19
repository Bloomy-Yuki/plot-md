<h1 align="center">Plot MD</h1>

<p align="center">Math plots in Obsidian from plain formulas. Type an expression in a <code>plot</code> code block and get a clean vector graph.</p>

Plot MD draws functions, points, areas, parametric and polar curves, implicit curves, differential equations, vector fields, heatmaps and complex functions. It adds calculus tools, sliders with animation, LaTeX labels, export to SVG or PNG, and saving animations as GIF or video. It works on desktop and mobile.

Plot MD is a fork of [QuickPlot](https://github.com/pensaci/obsidian-quickplot) by pensaci.
![hydrogen orbitals fading into each other: 4d, 4f, 4d, 4f, 4p](imgs/orbitals.gif)
```plot
n = 4
l = 2
m = 0
aspect: equal
range: [-3, 3, -1.5, 1.5]
heatmap((2n sqrt(x^2 + y^2))^(2l) exp(-2n sqrt(x^2 + y^2)) laguerre(n - l - 1, 2l + 1, 2n sqrt(x^2 + y^2))^2 legendre(l, m, x / sqrt(x^2 + y^2))^2)
```
<p align="center"><sub>Hydrogen orbitals |ψ<sub>4ℓm</sub>|² fading into each other: 4d<sub>0</sub>, 4f<sub>0</sub>, 4d<sub>1</sub>, 4f<sub>2</sub>, 4p<sub>0</sub>. The block above draws the first one; the animation's block is under <a href="#sliders-and-animation">Sliders and animation</a>.</sub></p>

## Quick start

1. Install Plot MD from **Settings → Community plugins → Browse** ([installation](#installation)).
2. In any note, write a `plot` code block with one expression per line:


```plot
exp(x)
x^(-x)
1/(x - 3)
```

![](imgs/functions.png)

Each line gets its own color, and the colors adapt to light and dark themes. Hover over a graph to read off coordinates.

## Contents

- [Quick start](#quick-start)
- [Installation](#installation)
- [The basics](#the-basics)
- [What you can plot](#what-you-can-plot)
- [Calculus and analysis](#calculus-and-analysis)
- [Equations](#equations)
- [Functions of two variables](#functions-of-two-variables)
- [Complex functions](#complex-functions)
- [Sliders and animation](#sliders-and-animation)
- [Random numbers](#random-numbers)
- [Styling: the `[...]` modifiers](#styling-the--modifiers)
- [Block options](#block-options)
- [Settings](#settings)
- [Development](#development)
- [Feedback](#feedback)
- [Credits and license](#credits-and-license)

For every function and argument, see the full reference in [`doc.md`](doc.md). For a note that exercises every feature, open [`examples.md`](examples.md) inside a vault.

## Installation

**From Obsidian**

1. Open **Settings → Community plugins** and turn off **Restricted mode** if it's on.
2. Click **Browse**, search for **Plot MD**, then click **Install** and **Enable**.

You can also open the [plugin page](https://obsidian.md/plugins?id=plot-md) and click **Install** there.

**By hand**

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Bloomy-Yuki/plot-md/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/plot-md/`.
3. Reload Obsidian and enable **Plot MD**.

> **Using QuickPlot too?** Both plugins draw `plot` blocks. Disable one of them, or give Plot MD a different keyword under **Settings → Plot MD → Code block keyword**.

## The basics

| You write | You get |
| :--- | :--- |
| `x^2 - 4`, `2sin(x)`, `\|x\|`, `sinx` | a function of $x$ (`y =` and `f(x) =` are optional) |
| `(1, 2)` | a point |
| `x = 3` | a vertical line |
| `// note` or `# note` | a comment, also at the end of a line |
| `x^2 [red, dashed, "label"]` | a styled line ([all modifiers](#styling-the--modifiers)) |
| `text(2, 1, "$\alpha$")` | a text at a point |
| `range: [-5, 5, -2, 2]` | a fixed window ([all block options](#block-options)) |

Without `range:`, every graph starts at $[-15, 15] \times [-5, 5]$, so plots across your notes share a scale. The window grows to fit points, vertices and shaded areas, but not endless waves like $\sin x$.

Hovering over a graph also shows two buttons, **Copy SVG** and **Copy PNG**, which copy the graph for slides or homework.

|               Functions               |          Points and lines          |     Areas     | Parametric curves |
| :-----------------------------------: | :--------------------------------: | :-----------: | :---------------: |
| <img src="imgs/basic_functions.png"/> | <img src="imgs/basic_points.png"/> | ![](imgs/Area.png) |  ![](imgs/polar.png)   |

## What you can plot

### Areas
---
```plot
sin(x)
area(sin(x), pi, 2pi) [cyan, "A"]      // between a curve and the x-axis
x
0.5x^2 - 1
area(x, 0.5x^2 - 1, -1.24, 3.24) [red, "B"] // between two curves
```

![](imgs/Area.png)

`area` only fills. List the curves on their own lines too if you want their outlines.

### Parametric and polar curves
---
```plot
(6cos(t), 4sin(t))                  // t runs over [0, 2π] by default
(0.4t cos(t), 0.4t sin(t)) [t: 0..4pi]
r = 1 + cos(θ)                      // polar; θ, theta or t
```

![](imgs/polar.png)


### Piecewise functions
---

```plot
{x < 0: -x, 0 <= x < 2: x^2, 1}
```

![](imgs/piecewise.png)

Conditions can be chained (`0 <= x < 2`) and combined with `and`, `or` and `==`. The last piece without a condition is the "otherwise" case.

Jumps, holes and vertical asymptotes are marked on every function: a filled and an open dot at a jump, an open dot at a hole, and a faint dashed line at a pole.

| Piecewise | Poles and holes | `floor(x)` |
| :---: | :---: | :---: |
| <img src="imgs/ext_piecewise.png"/> | <img src="imgs/ext_poles.png"/> | <img src="imgs/ext_floor.png"/> |

### Definitions with let
---
`let` names a formula or a helper function without drawing it. Later lines use the name as if you had written the formula there, so it may contain `x`, `y` (or `t`, `z`), parameters and sliders:

```plot
k = 5 [slider: 1..5]
let r2 = x^2 + y^2
let bump(u, w) = exp(-0.1 u / w^2)
heatmap(bump(r2, 1) cos(k sqrt(r2))) [range: 0..1]
```

![](imgs/lets.png)
### Text and live values
---
`text(x, y, "...")` writes text at a point, and `\val{...}` shows the value of a formula. Both work in titles, axis names and labels, and update while a slider moves:

```plot
a = 1.5 [slider: 0..3, play]
title: Parabola with $a = \val{a, 2}$
range: [-3, 3, -1, 5]
a x^2 ["$y = \val{a} x^2$", at: (1, a), right]
text(0, 4, "at $x = 1$: $y = \val{a, 1}$") [above]
```

![](imgs/textvaluedynamic.png)

- **Sides:** the text is centered on its point; `above`, `below`, `left` and `right` move it to that side.
- **Labels anywhere:** `at: (x, y)` puts the label of any line at a point, with the same sides. Here `at: (1, a)` keeps the label on the curve as $a$ changes.
- **Decimals:** `\val{a, 2}` shows 2 decimals, so the text keeps its width while it changes.

### Sums, products and sequences
---
`sum(term, k: a..b)` and `prod(term, k: a..b)` work in every formula, and `seq(object, n: a..b)` draws an object for each `n`:

```plot
n = 8 [slider: 1..40, step: 1, play]
range: [-1, 10, -1.2, 1.2]
sum(sin((2k - 1) x)/(2k - 1), k: 1..n)   // Fourier series of a square wave
seq((k, 1/(2k - 1)), k: 1..n) [red]      // its coefficients, one point each
```

![](imgs/sums.png)

- **Fast:** sums run natively, about as fast as writing the terms out.
- **Calculus:** derivatives, tangents and Taylor polynomials of sums are exact.
- **Objects:** `seq` repeats any line (points, curves, text, tangents) with one color and one legend entry; `\val{n}` in its label shows each object's `n`.

Sequences can be defined recursively, with starting values or a condition, and `seq` shows them:

```plot
c = 3.2 [slider: 2.5..4, step: 0.01, play]
u(n + 1) = c u(n) (1 - u(n)), u(0) = 0.2   // the logistic map
seq((n, u(n)), n: 0..60) [red]
```

![](imgs/recursive.png)

Press ▶: the points settle on one value, then jump between 2, 4, … values, and turn chaotic near $c = 3.57$. Fibonacci is `a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1`, and several parameters work too (`C(n, k) = …`).

A definition that calls itself only as its last step runs as a fast loop, fast enough for the Mandelbrot set:

```plot
range: [-2.2, 0.8, -1.2, 1.2]
aspect: equal
esc(n, a, b, u, v) = n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)
heatmap(100 - esc(100, x, y, 0, 0)) [magma]
```

![](imgs/mandelbrot.png)

## Calculus and analysis
---
Name a function with `f(x) = ...` and use it in later lines. Derivatives are computed exactly (power-series arithmetic), not by finite differences.

| You write                                  | You get                                                                              |
| :----------------------------------------- | :----------------------------------------------------------------------------------- |
| `f'(x)`, `f''(x)`, `d/dx(x^2 sin(x))`      | derivatives                                                                          |
| `tangent(f, 1)`                            | the tangent line at $x = 1$                                                          |
| `taylor(sin(x), 0, 7)`                     | the Taylor polynomial of degree 7 around 0                                           |
| `riemann(x^2, 0, 2, 8) [left]`             | a Riemann sum with its value (`left`, `right`, `mid`, `trapezoid`, `lower`, `upper`) |
| `integral(cos(x), 0)`                      | the antiderivative $\int_0^x \cos t\,dt$                                             |
| `integral(cos(x), 0, 1.5)`                 | the shaded area, labelled with its value                                             |
| `roots(f)`, `extrema(f)`, `inflections(f)` | marked points with coordinates                                                       |
| `intersect(f, g)`                          | where two graphs meet                                                                |

```plot
f(x) = x^3 - 3x
f'(x) [dashed]
tangent(f, 1.5)
extrema(f) [red]
```

![](imgs/derive.png)

|     Derivative and tangent      |         Taylor polynomials          |            Riemann sum             |
| :-----------------------------: | :---------------------------------: | :--------------------------------: |
| <img src="imgs/ext_deriv.png"/> |  <img src="imgs/ext_taylor.png"/>   | <img src="imgs/ext_riemann.png"/>  |
| **Roots, extrema, inflections** |          **Intersections**          |           **Integrals**            |
| <img src="imgs/ext_marks.png"/> | <img src="imgs/ext_intersect.png"/> | <img src="imgs/ext_integral.png"/> |

## Equations
---
### Implicit curves and regions
---
Any equation that isn't `y = f(x)` is drawn as a curve. Inequalities shade a region.

```plot
x^2 + y^2 = 4
y^2 = x^3 - x
y >= sin(x) [green]
```

![](imgs/shadedinf.png)


| Implicit curves | Regions |
| :---: | :---: |
| <img src="imgs/ext_implicit.png"/> | <img src="imgs/ext_inequality.png"/> |

### Differential equations
---
```plot
y' = x - y, y(0) = 1                      // one solution curve
y' = y(1 - y), y(0) = 0.1, y(0) = 2 [field] // two solutions + slope field
y'' = -y - 0.2y', y(0) = 1, y'(0) = 0      // second order
```

![](imgs/diffeq.png)

Without an initial condition, `y' = ...` draws only its slope field.

### Phase portraits and vector fields
---
```plot
x' = y, y' = -sin(x), (0.5, 0), (2, 0), (3.1, 0.05) [field]
field(-y, x)
```

![](imgs/phasefield.png)

The points after the equations are starting points for orbits. An arrow shows the direction of time.

| Phase portrait | Vector field |
| :---: | :---: |
| <img src="imgs/ext_phase.png"/> | <img src="imgs/ext_field.png"/> |

## Functions of two variables
---
```plot
heatmap(sin(x) cos(y))           // colors by value, with a color bar
contour(sin(x) cos(y), 0) [white] // level curves; omit the levels for about ten
```

![](imgs/heatmap.png)

| `contour(x^2 - y^2)` | `heatmap` with a contour |
| :---: | :---: |
| <img src="imgs/ext_contour.png"/> | <img src="imgs/ext_heatmap.png"/> |

## Complex functions
---
A line that uses `z` is drawn as a **domain coloring**. The hue shows the argument of $f(z)$, and the brightness its size.

```plot
(z - 1)/(z^2 + z + 1) [plain]
```

![](imgs/colorcomplex.png)

| Style | Shows | Good for |
| :--- | :--- | :--- |
| `bands` (default) | rings that crowd at zeros and poles | zeros, poles and their order |
| `plain` | zeros black, poles white | the textbook look |
| `phase` | hue only | branch cuts, essential singularities |

| `z^3 - 1` | `plain` | `sin(z)` | `sqrt(z)` | `exp(1/z) [phase]` |
| :---: | :---: | :---: | :---: | :---: |
| <img src="imgs/complex_roots.png"/> | <img src="imgs/complex_plain.png"/> | <img src="imgs/complex_sin.png"/> | <img src="imgs/complex_sqrt.png"/> | <img src="imgs/complex_essential.png"/> |

- `i` is the imaginary unit. `exp`, `log`, `sqrt`, `conj`, `re`, `im`, `arg` and `gamma` all work.
- `zeta(z)` uses a fast built-in Riemann zeta and draws in under a second.
- Points and curves can be drawn on top, for example to mark zeros.
- One complex function per block.

`grid(f(z))` shows a **conformal map**: where $f$ sends a square grid.

<img src="imgs/ext_cgrid_exp.png" width="50%"/>

### Special functions

`gamma`, `lgamma`, `zeta`, `erf`, `beta(a, b)`, and the orthogonal polynomials `laguerre(k, α, x)`, `legendre(l, m, x)` and `hermite(n, x)`.

<img src="imgs/ext_sfun.png" width="60%"/>

## Sliders and animation

Any name you assign becomes a parameter. Add `[slider: min..max]` to get a slider above the plot.

```plot
a = 1 [slider: 0..5, step: 0.1]
n = 3 [slider: 0..15, step: 1]
sin(a x)
taylor(sin(a x), 0, n) [dashed]
```

![sin(a x) with its Taylor polynomial](imgs/shot_slider_taylor.png)

Add `play` for a ▶ button that sweeps the slider. `duration: 10s` sets the speed, and `bounce` sweeps back and forth. The ⤓ button next to it saves the animation as a GIF or a video in your attachment folder. Heavy plots stay smooth while they move: heatmaps and domain colorings are drawn at a lower resolution during the motion, and at full quality once the slider stops.

```plot
k = 1 [slider: 0.5..4, bounce, duration: 3s]
sin(k x)
```

![sin(k x) with a bouncing slider](imgs/shot_slider_bounce.png)

Sliders also work in piecewise conditions, so one slider can switch between formulas: `{k == 1: ..., k == 2: ..., ...}`. For example, every hydrogen orbital $|\psi_{n\ell m}|^2$ in one heatmap, with sliders for $n$, $\ell$ and $m$:
![hydrogen orbital with sliders for n, l and m](imgs/shot_orbital_slider.png)

```plot
n = 3 [slider: 1..5, step: 1]
l = 2 [slider: 0..4, step: 1]
m = 1 [slider: 0..4, step: 1]
aspect: equal
range: [-3, 3, -1.5, 1.5]
heatmap((2n sqrt(x^2 + y^2))^(2l) exp(-2n sqrt(x^2 + y^2)) laguerre(n - l - 1, 2l + 1, 2n sqrt(x^2 + y^2))^2 legendre(l, m, x / sqrt(x^2 + y^2))^2)
```

The animation at the top crossfades five orbitals with one slider $s$. It uses `let` (see [Definitions with let](#definitions-with-let)): `rho` and `c` are the scaled radius and $\cos\theta$, `psi2(l, m)` is $|\psi_{4\ell m}|^2$ up to a constant, and `fade(d)` is 1 while an orbital shows and eases to 0 during the fades. Each orbital is divided by its 98th percentile so all of them fill the fixed color range `0..1`. Axes and grid are off.

```plot
s = 0 [slider: 0..5, step: 0.005, play, duration: 15s]
let fade(d) = min(max((0.7 - d) / 0.4, 0), 1)^2 (3 - 2 min(max((0.7 - d) / 0.4, 0), 1))
let rho = 8 sqrt(x^2 + y^2)
let c = x / sqrt(x^2 + y^2)
let psi2(l, m) = rho^(2l) exp(-rho) laguerre(3 - l, 2l + 1, rho)^2 legendre(l, m, c)^2
aspect: equal
range: [-3, 3, -1.5, 1.5]
axes: off
grid: off
heatmap(fade(min(abs(s), abs(s - 5))) psi2(2, 0) / 8.328 + fade(abs(s - 1)) psi2(3, 0) / 75.69 + fade(abs(s - 2)) psi2(2, 1) / 34.12 + fade(abs(s - 3)) psi2(3, 2) / 3110 + fade(abs(s - 4)) psi2(1, 0) / 0.9017) [range: 0..1]
```

## Random numbers

`random()`, `random(min, max)`, `randomInt(min, max)` and `randn(mean, sd)` give new numbers in every frame, so an animation gets fresh numbers at every tick. A cloud of 200 normally distributed points, redrawn as the slider plays:

```plot
range: [-4, 4, -3, 3]
aspect: equal
k = 0 [slider: 0..100, step: 1, play]
seq((randn(), randn()), n: 1..200) [blue]
```

`noise(n)` and `gnoise(n)` are fixed numbers for each `n` (uniform and normal). With them, a random walk keeps its earlier steps while it grows, one dot per tick:

```plot
seed: 162
range: [-12, 12, -8, 8]
aspect: equal
N = 0 [slider: 0..300, step: 1, play, duration: 15s]
X(n) = X(n - 1) + cos(2pi noise(n)), X(0) = 0
Y(n) = Y(n - 1) + sin(2pi noise(n)), Y(0) = 0
seq((X(n), Y(n)), n: 0..N) [blue]
(X(N), Y(N)) [red]
```

- **Repeatable:** the same slider position always shows the same frame, and a saved GIF or video shows the same numbers as the note.
- **Seed:** `seed: 162` gives the same walk every time the note is opened. Without it, every opening gives a new one.
- **Fast:** heatmaps of noise, `heatmap(noise(floor(x), floor(y)))`, are evaluated natively.

## Styling: the `[...]` modifiers

Put modifiers in square brackets at the end of a line, in any order: `x^2 [cyan, dashed, "f"]`.

| Modifier | Values |
| :--- | :--- |
| Color | `red`, `cyan`, `purple`, `blue`, `green`, `orange`, `amber`, `yellow`, `pink`, `teal`, `gray`, `#hex`, or `rgb(...)` |
| Line style | `solid`, `dashed`, `dotted`, `dashdot` |
| Label | `"text"`, may contain `$...$` LaTeX and `\val{a}` values; `label` uses the formula itself |
| Label position | `at: -2` (on the curve), `at: (2, 1)` (at a point), `above`, `below`, `left`, `right` |
| Curve range | `t: 0..4pi`, `θ: 0..6pi` |
| Hide coordinates | `nolabel` (on `roots`, `extrema`, …) |
| Complex style | `bands`, `plain`, `phase` |
| Fields | `field` (slope field), `unit` (equal-length arrows) |
| Riemann rule | `left`, `right`, `mid`, `trapezoid`, `lower`, `upper` |
| Slider | `slider: a..b`, `step: s`, `play`, `duration: s`, `bounce` |

## Block options

One per line, anywhere in the block.

| Option | Effect |
| :--- | :--- |
| `range: [xMin, xMax, yMin, yMax]` | a fixed window |
| `height: 600` | graph height (default 320; the width is always 1000) |
| `aspect: equal` | the same scale on both axes, so circles are round |
| `ticks: pi` (`yticks: pi`) | ticks at multiples of $\pi$ |
| `log: x`, `log: y`, `log: xy` | logarithmic axes |
| `title:`, `xlabel:`, `ylabel:` | text, may contain `$...$` and `\val{...}` |
| `axes: off` (`x`, `y`, `on`) | hides both axes or one of them |
| `grid: off` | hides the grid lines |
| `seed: 42` | the same [random numbers](#random-numbers) every time the note is opened |
| `resolution: high` (`low`, `medium`, `max`, or 0.1–2) | sharper or faster heatmaps, regions, complex plots and implicit curves |

| `ticks: pi` | `log: xy` | `aspect: equal` |
| :---: | :---: | :---: |
| <img src="imgs/ext_pi.png"/> | <img src="imgs/ext_log.png"/> | <img src="imgs/ext_aspect.png"/> |

## Settings

Under **Settings → Plot MD**:

- Theme mode and color order for light and dark themes
- Default line style and curve thickness
- Code block keyword (default `plot`)
- Whether `log(x)` means base 10
- Complex plot style, heatmap colormap and image resolution (also per block with `resolution:`)
- Whether slow plots use a lower resolution while a slider moves
- Legend, hover coordinates, discontinuity marks and export buttons on or off
- Maximum graph width

## Development

```sh
npm install
npm run build   # type-checks and writes main.js
npm test        # unit tests
```

The source is in `src/`. `main.ts` holds the plugin, and the numerical parts (ODEs, implicit curves, complex functions, calculus, analysis, orthogonal polynomials) each have their own module.

## Feedback

Found a bug, or a formula that doesn't plot the way you expect? Open an [issue](https://github.com/Bloomy-Yuki/plot-md/issues) with the code block that causes it.

## Credits and license

Plot MD is based on [QuickPlot](https://github.com/pensaci/obsidian-quickplot) by pensaci. Both are released under the [MIT License](LICENSE). Expressions are evaluated with [mathjs](https://mathjs.org).
