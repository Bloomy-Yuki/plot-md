# Plot MD reference

Every line type, function and option of the Plot MD plugin, with all arguments. For pictures and longer explanations see [`README.md`](README.md); [`examples.md`](examples.md) has a test block for each feature.

A plot is a `plot` code block with one item per line:

````
```plot
range: [-5, 5, -3, 3]
f(x) = x^3 - 3x ["f"]
roots(f) [red]
```
````

Notation used below:

- `f` stands for an expression in `x` (`x^2 sin(x)`) or the name of a function defined in the block (`f`, as in `f(x) = ...`).
- `a`, `b`, `n`, … are numbers or constant expressions (`2pi`, `sqrt(2)`, a parameter `k`).
- `[...]` at the end of a line holds modifiers (see [Modifiers](#modifiers)). Square brackets in a signature below mean "optional".

---

## 1. Block options

One option per line, anywhere in the block. Options are not drawn.

| Option | Arguments | Effect |
| :--- | :--- | :--- |
| `range: [xMin, xMax, yMin, yMax]` | four numbers or expressions (`-2pi`, `a + 1` with a parameter `a`), `xMin < xMax`, `yMin < yMax` | Fixes the window. Without it the window is `[-15, 15] × [-5, 5]`, expanded to show extrema, points and areas. |
| `height: n` | number 120–2000 (`px` optional) | Graph height in SVG units (the graph is 1000 wide; default 320). Also labels the y-axis. |
| `aspect: equal` | `equal` (or `1`), `auto` | Same scale on both axes. The height follows from the range (160–920); if that is out of bounds, the window is widened. Not with log axes. |
| `ticks: pi` | `pi` / `π`, or `auto` | x-ticks at multiples of π (π/4, π/2, π, 2π, … depending on the range). |
| `xticks: pi` | same | Same as `ticks:`. |
| `yticks: pi` | same | y-ticks at multiples of π. |
| `log: x` / `log: y` / `log: xy` | `x`, `y`, `xy` (`yx`, `both`); `scale:` is a synonym | Logarithmic axes with decade ticks. Ranges must be positive. Not with implicit curves, regions, contours, heatmaps, vector fields, phase portraits or slope fields. |
| `xlabel: text` | any text, may contain `$...$` and [`\val{...}`](#values-in-labels) | Name at the right end of the x-axis. |
| `ylabel: text` | any text, may contain `$...$` and `\val{...}` | Name at the top of the y-axis. |
| `title: text` | any text, may contain `$...$` and `\val{...}` | Heading above the graph. |
| `axes: off` | `off` (`none`), `x`, `y`, `on` (`axis:` is a synonym) | Hides both axes, or keeps only the x- or y-axis: line, arrow, ticks, numbers, and its `xlabel`/`ylabel`. Hover readout, color bars and point labels stay. |
| `grid: off` | `off`, `on` | Hides the grid lines. Not to be confused with `grid(f)` for conformal maps. |
| `seed: n` | any number | Fixes the [random numbers](#10-random-numbers) of the block, so it looks the same every time the note is opened. Without it, the block gets new random numbers each time its note is opened. |
| `resolution: high` | `low` (0.25), `medium` (0.5), `high` (1), `max` (2), a number from 0.1 to 2, or `auto` (the setting) | Pixels per graph unit for heatmaps, regions and domain colorings (the plot area is 920 units wide, so `high` gives 920-pixel-wide images), and the detail of implicit curves and contours. Overrides the **Image resolution** setting for this block. Higher is sharper but slower: `max` computes 16 times as many pixels as `medium`. Use `high` or `max` for sharp **Copy PNG** images and saved animations. |

Comments: a line starting with `//` or `#`, or a trailing `// ...` after an item. Blank lines are ignored.

---

## 2. Expressions

Expressions use [mathjs](https://mathjs.org/docs/reference/functions.html) syntax, with these conveniences:

| You write                                 | Means                                                                                                                                                            |
| :---------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2x`, `3(x+1)`, `(x+1)(x-1)`              | implicit multiplication                                                                                                                                          |
| `pi (x - 1)`, `a (x + 1)`, `x (x - 1)`    | also multiplication: after a variable, constant or parameter, `(` starts a factor, not a call (functions such as `sin (x)` and your own `f (x)` are still calls) |
| `1e5`, `2.5e-3`                           | numbers in scientific notation (`1e-3x` is `0.001 x`)                                                                                                            |
| `sinx`, `cosx`, `sqrtx`, `expx`, `lnx`, … | `sin(x)`, … (also with `t` and `z`)                                                                                                                              |
| `sin^2(x)`                                | `(sin(x))^2` (all trig, hyperbolic, `ln`, `log`)                                                                                                                 |
| `abs(x - 1)`                              | \|x - 1\|                                                                                                                                                        |
| `ln(x)`                                   | natural log                                                                                                                                                      |
| `log(x)`                                  | natural log, or base 10 if **Interpret log(x) as base-10** is on in the settings                                                                                 |
| `pi`, `e`, `i`, `tau`, `phi`              | constants                                                                                                                                                        |

### Functions available in expressions

All mathjs functions work. The most useful ones:

| Group | Functions |
| :--- | :--- |
| Powers, roots, logs | `sqrt(x)`, `cbrt(x)`, `nthRoot(x, n)`, `exp(x)`, `log(x)`, `log(x, base)`, `log10(x)`, `log2(x)`, `pow(x, y)` |
| Trigonometric | `sin`, `cos`, `tan`, `sec`, `csc`, `cot`, `asin`, `acos`, `atan`, `atan2(y, x)`, `asec`, `acsc`, `acot` |
| Hyperbolic | `sinh`, `cosh`, `tanh`, `sech`, `csch`, `coth`, `asinh`, `acosh`, `atanh` |
| Rounding, pieces | `abs`, `sign`, `floor`, `ceil`, `round`, `fix`, `mod(x, m)`, `max(a, b, …)`, `min(a, b, …)` |
| Special functions | `gamma(x)`, `lgamma(x)`, `factorial(n)`, `zeta(s)` (fast, real and complex), `erf(x)` (real and complex), `beta(a, b)` (real and complex) |
| Orthogonal polynomials | `laguerre(k, x)`, `laguerre(k, α, x)` (generalized Laguerre $L_k^{(\alpha)}$), `legendre(l, x)`, `legendre(l, m, x)` (associated Legendre $P_l^m$ with the Condon–Shortley phase; $0$ for $\lvert m\rvert > l$, undefined outside $[-1, 1]$), `hermite(n, x)` (physicists' $H_n$). Degrees must be whole numbers $\ge 0$. |
| Complex numbers | `re(z)`, `im(z)`, `arg(z)`, `abs(z)`, `conj(z)` |
| Sums and products | `sum(term, k: a..b)`, `prod(term, k: a..b)` (see [below](#sums-and-products)) |
| Random numbers | `random()`, `random(min, max)`, `randomInt(min, max)`, `randn()`, `noise(k)`, `gnoise(k)` (see [section 10](#10-random-numbers)) |
| Logic (for conditions) | `<`, `<=`, `>`, `>=`, `==`, `!=`, `and`, `or`, `not`, `cond ? a : b`; chains like `0 <= x < 1`. A line with `? :` is a formula, not a region: `x > 0 ? x : -x`, `f(x) = x < 1 ? 0 : x f(x - 1)` |

Points where a function is undefined (`sqrt(-1)` for real plots, `1/0`) are left out of the curve.

### Sums and products

`sum(term, k: a..b)` adds the term for $k = a, a + 1, \dots, b$, and `prod(term, k: a..b)` multiplies them. They work in every formula: curves, heatmaps, regions, complex functions, `let`, parameters and `\val{...}`.

```plot
n = 10 [slider: 1..50, step: 1, play]
sum(sin((2k - 1) x)/(2k - 1), k: 1..n)   // Fourier series of a square wave
sum(x^k/k!, k: 0..n) [dashed]            // partial sums of e^x
```

- The index can have any name except `x`, `y`, `z` and `t`. Inside the term it hides a parameter or `let` of the same name.
- The bounds may use parameters, sliders and `x`: `sum(1, k: 1..floor(x))` is a staircase. The index goes up in steps of 1 from `a`, and `b` counts when it is reached (a slider at 4.9999 still includes 5). If `b < a`, the sum is 0 and the product 1.
- Sums nest: `sum(sum(j k, j: 1..k), k: 1..n)`.
- At most 100,000 terms, and the bounds must be finite.
- Derivatives, tangents and Taylor polynomials of a sum are exact when its bounds don't depend on `x`.
- mathjs' own `sum(1:5)` and `sum([1, 2, 3])` still work.
- Sums are evaluated natively. Parts of the term that don't use the index, like `exp(-x^2)` in `sum(exp(-x^2) cos(k x), k: 1..50)`, are computed once per point instead of once per term.

---

## 3. Functions of x

| Line | Draws |
| :--- | :--- |
| `expr` | the graph $y = \text{expr}$ |
| `y = expr` | same |
| `name(x) = expr` | the graph, and defines `name` for the rest of the block (any name: `f`, `g2`, `speed`) |
| `x = a` | vertical line at $x = a$ (`a` must not contain `y`) |

A defined function can be called anywhere later: `f(x - 1)`, `f(x)^2`, `tangent(f, 1)`, and so on.

### Definitions with let

| Line | Defines (draws nothing) |
| :--- | :--- |
| `let name = expr` | a named formula: every later use of `name` means `(expr)` |
| `let name(a, b, ...) = expr` | a helper function with any parameter names and any number of arguments: `name(u, v)` means `(expr)` with `u`, `v` put in for `a`, `b` |

- The formula may use `x`, `y`, `t`, `z` (meaning the point being drawn where the name is used), parameters, sliders and lets defined **above** it. Lines anywhere in the block can use a let.
- A let is put in as text before the line is read, so a line keeps its meaning: `y = rho` is still a curve, `heatmap(rho)` still a heatmap, and plain formulas keep the fast evaluation.
- `a rho` and `2rho` are products, `sin rho` is `sin(rho)`.
- Names can't be plot variables or keywords (`x`, `y`, `z`, `t`, `r`, `w`, `e`, `i`, `pi`, `theta`, `phi`, `tau`, `range`, `height`, `let`), built-in functions or constants (`sin`, `gamma`, …), parameters of the block, other lets, or `f(x) = ...` names. A let function's parameters hide lets of the same name inside its formula.
- Lets are not put into labels, `[...]` modifiers (slider bounds, `range:`) or option lines (`title:`, `xlabel:`, …). Labels and legends show the line as written. Formulas in [`\val{...}`](#values-in-labels) may use lets. A let is not put in for the index of `sum`, `prod` or `seq`.
- Unlike `f(x) = ...`, a let function has no derivatives `f'`; define it with `f(x) = ...` for that.

### Recursive definitions

A definition whose parameter is not `x` defines a sequence, or another function of whole numbers. It may call itself. It is not drawn: show it with [`seq`](#sequences-of-objects), in a formula like `a(floor(x))`, or in a label with `\val{a(10)}`.

```plot
a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1   // Fibonacci
seq((n, a(n)), n: 0..10) [red]
```

| You write | Meaning |
| :--- | :--- |
| `a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1` | starting values after the formula |
| `a(0) = 0` on a line of its own | a starting value, anywhere in the block |
| `f(n) = n == 0 ? 1 : n f(n - 1)` | a condition instead of starting values |
| `u(n + 1) = c u(n) (1 - u(n)), u(0) = 0.2` | the next value from the previous ones (here the logistic map) |
| `C(n, k) = k == 0 or k == n ? 1 : C(n - 1, k - 1) + C(n - 1, k)` | several parameters |

- Definitions can stand anywhere in the block, before or after the lines that use them, and they may call each other.
- Each value is computed once per drawing, and `a(500)` first computes `a(2)`, `a(3)`, … in order, so long sequences stay fast.
- A recursion that never reaches a starting value (`a(-1)` above, or `a(2.5)`) gives a red error line after 1000 steps. In a curve such as `a(floor(x))`, those points are left out.
- Starting values take numbers or expressions: `a(-1) = 0`. With a single name, `a(m) = 1` is a definition, not a starting value.
- The formula may use its parameters, sliders, parameters of the block, `sum`, `prod` and the block's functions, but not `x` or `y`. A parameter hides a slider or let of the same name.
- The name can't be a built-in function (`sin`, `sum`, `E`, …), a parameter of the block, or `x`, `y`, `z`, `t`, `r`, `w`. A function of `x` is drawn as a curve instead (`f(x) = …`); recursion works there too.
- Arguments may be complex numbers: `m(n, c) = n == 0 ? 0 : m(n - 1, c)^2 + c` with `w = m(8, z)` colors the 8th iterate of the Mandelbrot map.

**Loops.** A formula whose only call of itself is its last step, as in `esc` below (the call is a whole branch of `… ? … : …`), runs as a loop: up to 100000 steps instead of 1000, with no cache entry per step. That is fast enough for a heatmap with one call per pixel, such as the Mandelbrot set:

```plot
range: [-2.2, 0.8, -1.2, 1.2]
aspect: equal
esc(n, a, b, u, v) = n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)
heatmap(100 - esc(100, x, y, 0, 0)) [magma]
```

`esc` runs $z \mapsto z^2 + c$ for $c = a + bi$ and $z = u + vi$, written out in real and imaginary parts, until $|z| > 2$ or no steps are left, and returns the steps left; `100 - esc(…)` counts the steps taken. With complex numbers it reads `esc(n, c, z) = n == 0 or abs(z) > 2 ? n : esc(n - 1, c, z^2 + c)` and `heatmap(100 - esc(100, x + i y, 0))`, about half as fast. `esc(60, k, 0.156, x, y)` with a slider `k` draws Julia sets.

- A definition that keeps running into the step limit in one drawing (an endless recursion at many pixels) stops being evaluated after a while, so a heatmap of it doesn't freeze the note.

### Derivatives

| Line | Draws |
| :--- | :--- |
| `f'(x)` | first derivative of a defined function `f` (also `f′(x)`) |
| `f''(x)` | second derivative (also `f″(x)`, `f′′(x)`) |
| `d/dx(expr)` | derivative of an expression without naming it |
| `d^2/dx^2(expr)` | second derivative (`d2/dx2(...)` also works) |

`f'` and `f''` can be used inside expressions: `f(x) - x f'(x)`. Derivatives are exact up to rounding (power-series arithmetic). For `gamma`, `zeta`, `erf`, `beta` and piecewise functions they use finite differences. At kinks (`abs` at 0) the derivative is undefined.

### Piecewise functions

```
{cond1: expr1, cond2: expr2, ..., otherwise}
```

| Part | Notes |
| :--- | :--- |
| `cond: expr` | used where `cond` is true; the first true condition wins |
| `otherwise` | last piece without a condition (or `else: expr`, `otherwise: expr`); optional; without it the function is undefined where no condition holds |

Conditions may be chained (`0 <= x < 2`) and use `and`, `or`, `==`, `!=`, `≤`, `≥`. A piecewise part can be part of a larger expression (`2 {x < 0: 1, -1}`) or a definition (`f(x) = {...}`). Pieces may also use `y` and `t` where the line has them: `heatmap({y < 0: x^2, y^2})`, `x^2 + {y > 0: y, 0} = 1`, `(t, {t < 3: t, 1})`. Conditions on a slider parameter switch between whole formulas: `{k == 1: ..., k == 2: ..., ...}`.

### Discontinuities (automatic)

Every plain function, defined function and piecewise function is checked for discontinuities in the window:

| Kind | Shown as |
| :--- | :--- |
| vertical asymptote (pole) | faint dashed vertical line |
| jump | curve broken; filled dot at the value, open dot at the other one-sided limit |
| hole (undefined, limit exists) | open dot |
| removable point (defined, but ≠ limit) | open dot at the limit, filled dot at the value |

Off with the setting **Mark discontinuities**. With more than 60 in the window, none are marked.

---

## 4. Calculus helpers

| Line | Arguments | Draws |
| :--- | :--- | :--- |
| `tangent(f, a)` | `f`: expression or name; `a`: point | tangent line at $x = a$, with a dot at $(a, f(a))$. Error if $f$ is not differentiable there. |
| `taylor(f, a, n)` | `a`: centre; `n`: degree, whole number 0–40 (default 3) | Taylor polynomial of degree `n` around `a`, with a dot at the centre. |
| `riemann(f, a, b, n) [rule]` | `a < b`; `n`: number of pieces, 1–2000 (default 10); `rule`: modifier, see below | `n` rectangles (or trapezoids) and a label with the value of the sum. |
| `integral(f, a)` | `a`: lower bound | the antiderivative $F(x) = \int_a^x f(t)\,dt$, with a dot at $(a, 0)$. |
| `integral(f, a, b)` | bounds in any order | the shaded area between $f$ and the x-axis, labelled `∫ ≈ value`. |
| `area(f, a, b)` | bounds in any order | shaded area between $f$ and the x-axis, no label. |
| `area(f, g, a, b)` | two functions, two bounds | shaded area between $f$ and $g$. |

Riemann rules (modifier in brackets): `left`, `right`, `mid` (default), `trapezoid`, `lower`, `upper` (Darboux sums: minimum / maximum on each piece).

Taylor: functions without a series rule (`gamma`, `zeta`, `erf`, `beta`) use the Cauchy integral formula on a circle of radius ½ around `a`, which is only correct if the function is analytic on that disc.

### Points of a function

These mark points with their coordinates; they don't draw the function itself.

| Line | Arguments | Marks |
| :--- | :--- | :--- |
| `roots(f)` | one function | zeros, including double zeros (`zeros(f)` is the same) |
| `extrema(f)` | one function | local maxima and minima, including kinks |
| `inflections(f)` | one function | points where $f''$ changes sign |
| `intersect(f, g)` | two functions | points where the graphs cross or touch |

Only points inside the window are shown. Coordinates are shown with 4 significant digits; they are hidden with more than 12 points or with `[nolabel]`.

---

## 5. Points, curves and regions

| Line | Arguments | Draws |
| :--- | :--- | :--- |
| `(a, b)` | two constants | a point |
| `(x(t), y(t))` | two expressions in `t` | a parametric curve for $t \in [0, 2\pi]$; change with `[t: t0..t1]` |
| `r = expr` | expression in `θ` (or `theta`, `t`) | a polar curve for $\theta \in [0, 2\pi]$; change with `[θ: a..b]` or `[t: a..b]`; also `r(θ) = expr` |
| `lhs = rhs` | any equation in `x` and `y` that is not `y = f(x)` or `x = a` | implicit curve, e.g. `x^2 + y^2 = 4`, `x = y^2` |
| `lhs < rhs` | also `<=`, `>`, `>=`, `≤`, `≥` | shaded region where it holds; edge dashed for `<`, `>`, solid for `<=`, `>=`; only one relation per line |
| `text(x, y, "text")` | a position and a quoted text | the text centered at $(x, y)$, no dot (see below) |
| `seq(object, n: a..b)` | any line, and a range for `n` | the object for each $n = a, a + 1, \dots, b$ (see [below](#sequences-of-objects)) |

### Text on the plot

`text(x, y, "...")` writes a text at the point $(x, y)$. The text may contain `$...$` math and [values](#values-in-labels); the position may use parameters and sliders, so a text can move with an animation.

```plot
range: [-4, 4, -2, 2]
sin(x)
text(pi/2, 1, "maximum") [above]
text(-pi, 0, "$\sin(-\pi) = 0$") [below, right, red]
```

- The text is centered on its point. `above`, `below`, `left` and `right` put it on that side of the point instead; combine one of each, as in `[above, right]`.
- Without a color the text has the color of the axes; `[red]` and the other colors change it.
- Text whose point is outside the plot area is left out. Without `range:`, the window grows to include the point, as for `(a, b)`.
- Text lines have no legend entry. Other labels avoid them when they look for a free spot.

`[at: (x, y)]` puts the label of any line at a point in the same way, with the same sides: `sin(x) ["$\sin x$", at: (-2, 1.5), above]`. `at: a` keeps placing a function's label on the curve at $x = a$.

### Values in labels

`\val{formula}` in a label, a `text(...)` line, a title or an axis name shows the value of the formula. It may use parameters, sliders, lets and functions defined in the block, and it updates while a slider moves:

```plot
a = 1.5 [slider: 0..3, play]
title: Parabola with $a = \val{a, 2}$
range: [-3, 3, -1, 5]
a x^2 ["$y = \val{a} x^2$", at: (1, a), right]
text(0, 4, "at $x = 1$: $y = \val{a, 1}$") [above]
```

- `\val{a}` shows whole numbers below $10^{15}$ exactly and other values with 4 significant digits (`2.88e+18`).
- `\val{a, 2}` always shows 2 decimals (up to 12), so the text keeps its width while a slider moves.
- Inside `$...$` the value is typeset as math (`1.5 \times 10^{21}` for large numbers); outside it is plain text.
- Values that are not real numbers show as `undefined`, and $\pm\infty$ as `∞`.
- The formula can't use `x` or `y`: a label has one value, not one per point. Formulas that can't be evaluated give a red error line.

### Sequences of objects

`seq(object, n: a..b)` draws an object once for each $n = a, a + 1, \dots, b$. The object can be anything a line can draw: a point, a curve, a text, a tangent, or another `seq`. It also shows [recursive definitions](#recursive-definitions): `seq((n, a(n)), n: 0..20)`.

```plot
range: [0, 13, 0, 4]
seq((n, sum(1/k, k: 1..n)), n: 1..12) [red]                       // the harmonic numbers
ln(x) + 0.5772 [dashed, "$\ln x + \gamma$"]
seq(text(n, sum(1/k, k: 1..n), "$H_{\val{n}}$"), n: 1..4) [above, left]
```

- Modifiers in `[...]` at the end of the line apply to every object. `\val{n}` in a label shows each object's own `n`: `seq((n, n^2), n: 1..5) ["$P_{\val{n}}$"]`.
- The bounds may use parameters and sliders, so the number of objects can follow a slider.
- All objects share one color and one legend entry.
- Objects that can't be drawn (`1/n` at `n = 0`) are left out. A red error line appears only if none of them can be drawn.
- At most 1000 objects per line, nested `seq`s included.

---

## 6. Differential equations

### First order

```
y' = f(x, y), y(a) = b, y(a2) = b2, ...
```

- Also `dy/dx = ...` and `y′ = ...`.
- Each `y(a) = b` gives one solution curve through $(a, b)$, solved forwards and backwards across the window (RK4).
- Without initial conditions, the slope field is drawn. `[field]` adds the slope field to the curves.
- Curves stop where the solution blows up.

### Second order

```
y'' = f(x, y, y'), y(a) = b, y'(a) = c, ...
```

- Also `d^2y/dx^2 = ...` and `y″ = ...`. Use `y'` (or `dy/dx`) on the right for the first derivative.
- Every curve needs both `y(a) = b` and `y'(a) = c` at the same `a`; the n-th `y(...)` pairs with the n-th `y'(...)`.
- `[field]` is not allowed for second order.

### Planar systems (phase portraits)

```
x' = P(x, y), y' = Q(x, y), (x0, y0), (x1, y1), ...
```

- Also `dx/dt = ..., dy/dt = ...`.
- Each starting point gives one orbit, with an arrowhead showing the direction of time.
- Without starting points, the direction field is drawn; `[field]` adds it to orbits.
- Only autonomous systems: no `t` on the right-hand sides.

### Vector fields

| Line | Arguments | Draws |
| :--- | :--- | :--- |
| `field(P, Q)` | two expressions in `x`, `y` | arrows of $F(x, y) = (P, Q)$, length proportional to $\lvert F\rvert$; `[unit]` for equal lengths |

---

## 7. Functions of two variables

| Line | Arguments | Draws |
| :--- | :--- | :--- |
| `contour(f)` | expression in `x`, `y` | about 10 labelled level curves |
| `contour(f, c1, c2, ...)` | any number of levels | the level curves $f = c_1, c_2, \dots$ |
| `heatmap(f)` | expression in `x`, `y` | colors by value (viridis), with a color bar over the 2nd–98th percentile |

Heatmap colors (modifiers, in any order):

| Modifier | Effect |
| :--- | :--- |
| `viridis` (default), `plasma`, `magma`, `inferno`, `cividis`, `turbo`, `coolwarm`, `grayscale` | named colormap, low values first; the default is set in the settings |
| `colors: c1..c2..c3` | your own colormap: two or more colors joined by `..`, spread evenly from low to high (`colors: blue..white..red`, `colors: #000..#f80`). Names and `#hex`; `rgb(...)` does not work here because of its commas. `colors: magma` is the same as `magma`. |
| `reverse` | flips the colormap |
| `range: lo..hi` | fixed ends of the color scale; values outside get the end colors. Ends may be expressions and slider parameters (`range: -a..a`), or `auto` for one end (`range: 0..auto`). |
| `range: full` | data ends at the minimum and maximum instead of the 2nd and 98th percentile |

Example: `heatmap(sin(x y)) [coolwarm, range: -1..1]`. A fixed range keeps the colors comparable while a slider animates the formula; with the automatic range the scale is recomputed every frame.

Hover shows $f(x, y)$ (contours, heatmaps) or $F = (P, Q)$ (fields, phase portraits).

---

## 8. Complex functions

| Line | Arguments | Draws |
| :--- | :--- | :--- |
| `expr` using `z` | expression in `z` | domain coloring of $f(z)$ (hue = argument, brightness = modulus); one per block; window `[-3, 3] × [-2i, 2i]` with equal scales by default |
| `w = expr` | same | same |
| `grid(f)` | expression in `z` | image of the grid of $[-1, 1] \times [-i, i]$ under $f$ (lines $\operatorname{Im} z = c$ in the first color, $\operatorname{Re} z = c$ in the second), with equal axis scales |
| `grid(f, xMin, xMax, yMin, yMax)` | source rectangle | same, for that rectangle |
| `grid(f, xMin, xMax, yMin, yMax, n)` | `n`: lines per direction, 1–60 (default 10) | same, with `n` lines |

Domain coloring styles (modifier): `bands` (default, set in the settings), `plain`, `phase`. Points and parametric curves can be drawn on top of a domain coloring. Use `i` for the imaginary unit (`z^2 + 1`, `3i z`).

---

## 9. Parameters and sliders

```
name = value [slider: min..max, step: s, play, duration: s, bounce]
```

| Part | Notes |
| :--- | :--- |
| `name` | any identifier except `x`, `y`, `z`, `t`, `r`, `w`, `e`, `i`, `pi`, `theta`, `phi`, `range`, `height` |
| `value` | constant expression; may use other parameters (`b = 2a`) |
| `slider` | adds a slider above the plot; without a range it spans `value ± 5` (at least `0..1`) |
| `slider: min..max` | slider range; bounds may be expressions (`0..2pi`) |
| `step: s` | slider step; default is about 1/200 of the range |
| `play` | adds a ▶/⏸ button that sweeps the value from min to max and starts over |
| `duration: s` | seconds per sweep (default 5; `s` suffix optional); implies `play` (`play: s` is the same) |
| `bounce` | sweeps back and forth instead of starting over; implies `play` |
| ⤓ button | appears next to ▶; saves one loop of the animation in the note's attachment folder: a GIF (20 fps, 1000 px wide; one shared palette, a fixed grain in gradients instead of color bands; each frame covers only the area that changed, repeated frames are merged, so stepped sliders and moving curves stay small) or a video (30 fps, 2×; MP4/H.264 where the system can encode it, otherwise WebM/VP9, which is sharper and much smaller than a GIF) |

Example: `a = 0 [slider: 0..2pi, play, duration: 8s]`. The animation runs only while the note is open and stops when the block is re-rendered. Dragging the slider while playing continues from there.

Saving an animation renders every frame off-screen at fixed slider values, with the other sliders at their current positions, so the file is smooth even when the plot redraws slowly. A notice shows the progress; click it to cancel. Titles above the graph are not part of the frames, and `$...$` labels are drawn as plain text (as with **Copy PNG**). The file is looping and has no sound.

Parameters work in every expression, curve range (`t: 0..a`), initial condition, `range:` value and argument (`taylor(f, 0, n)`, `riemann(f, 0, b, n)`, `grid(...)`). Whole-number arguments (Taylor degree, Riemann pieces, grid lines) need a slider with `step: 1`. `height:` takes a plain number.

**Speed.** Formulas built from arithmetic, comparisons, `? :`, the elementary and special functions above, `let` definitions and your own `f(x)` are evaluated natively instead of by mathjs, and a subexpression that occurs several times (as after `let`) is computed once per point. Complex formulas f(z) are evaluated the same way for domain colorings and conformal grids, and so are real plots with complex steps, such as `heatmap(abs(zeta(x + y i)))`. When a plot takes longer than about 45 ms to draw, moving a slider or playing an animation draws heatmaps, regions and domain colorings at a lower resolution (between a quarter and a half, chosen from how long the images take, so large plots such as `aspect: equal` ones move as smoothly as small ones) and implicit curves a bit coarser; the full-quality plot follows a quarter of a second after the slider stops. **Lower resolution while moving** in the settings turns this off. Saved GIFs and videos always use full quality.

---

## 10. Random numbers

| Function | Value |
| :--- | :--- |
| `random()` | uniform in $[0, 1)$ |
| `random(max)`, `random(min, max)` | uniform in $[0, \text{max})$ or $[\text{min}, \text{max})$ |
| `randomInt(max)`, `randomInt(min, max)` | a whole number from `min` (default 0) to `max - 1`: `randomInt(1, 7)` is a die |
| `randn()`, `randn(mean, sd)` | normally distributed (standard normal without arguments) |
| `noise(k)`, `noise(k1, k2, …)` | uniform in $[0, 1)$, the same number for the same arguments |
| `gnoise(k)`, `gnoise(k1, k2, …)` | standard normal, the same number for the same arguments |

**`random`, `randomInt` and `randn` give a new number at every call:** once per frame in a parameter (`a = random()`), at every point of a curve or heatmap (`y = sin(x) + 0.1 randn()` is a noisy sine), for each object of a `seq` and for each term of a `sum`. The numbers of a frame come from the block's seed and the slider values. So each slider position, and so each tick of an animation, has its own numbers, and going back to a position shows the same frame again. The sharp frame after a slider stops, a theme change, and saved GIFs and videos show the same numbers as the note.

```plot
range: [-4, 4, -3, 3]
aspect: equal
k = 0 [slider: 0..100, step: 1, play]
seq((randn(), randn()), n: 1..200) [blue]   // a new cloud of 200 points every tick
```

**`noise(k)` and `gnoise(k)` depend only on their arguments and the seed**, not on the frame: `noise(17)` is the same number in every frame. Use them where something must stay put while a slider moves, like the steps of a random walk. Press ▶: one dot per tick, and the earlier dots stay where they are.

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

Each step has length 1 in the direction $2\pi \cdot \text{noise}(n)$. `X` and `Y` call the same `noise(n)`, so they share the angle; `noise(n, 1)` and `noise(n, 2)` are two independent numbers for step `n`. Coin flips: `S(n) = S(n - 1) + (noise(n) < 0.5 ? -1 : 1), S(0) = 0`. Gaussian steps: `B(n) = B(n - 1) + gnoise(n), B(0) = 0`.

- **Seed.** `seed: 42` fixes all random numbers of a block. Without it, the block gets a new seed each time its note is opened or the block is edited.
- A recursive definition computes each value once per frame. So `B(n) = B(n - 1) + randn(), B(0) = 0` is one consistent walk within a frame, but a different walk in each frame. Use `gnoise(n)` for a walk that stays.
- A sweep that starts over shows the same numbers again, and `bounce` shows them backwards on the way back.
- `let r = random()` puts `random()` in for each use of `r`, so `r - r` is not 0. Use a parameter `r = random()` for one number per frame.
- Curves that use `random`, `randomInt` or `randn` get no discontinuity marks.
- These are mathjs' names and arguments, but matrix forms like `random([2, 2])` give an error, and mathjs' `pickRandom` does not use the seed.

---

## Modifiers

Put them in brackets at the end of a line, comma-separated, in any order: `x^2 [red, dashed, "f(x)"]`.

| Modifier | Values | Applies to |
| :--- | :--- | :--- |
| color | `red`, `cyan`, `purple`, `violet`, `blue`, `green`, `orange`, `amber`, `yellow`, `pink`, `teal`, `white`, `black`, `gray`/`grey`, `#hex`, `rgb(...)`, `hsl(...)` | everything |
| line style | `solid`, `dashed`, `dotted`, `dashdot` | curves, lines, region edges, contours |
| `"text"` | label text; `$...$` parts are rendered as LaTeX; `\$` for a literal dollar; [`\val{...}`](#values-in-labels) shows a value | everything |
| `label` | uses the line itself as the label | everything |
| `at: a` | puts the label at $x = a$ | functions, ODE curves |
| `at: (x, y)` | puts the label at the point $(x, y)$ | everything |
| `above`, `below`, `left`, `right` | side of the point for `at: (x, y)` and `text(...)`; centered without | text lines, labels with `at: (x, y)` |
| `nolabel` | hides coordinates | `roots`, `extrema`, `inflections`, `intersect` |
| `t: a..b`, `θ: a..b`, `theta: a..b` | parameter range | parametric and polar curves |
| `field` | adds a slope or direction field | `y' = ...`, `x' = ..., y' = ...` |
| `unit` | equal-length arrows | `field(P, Q)` |
| `left`, `right`, `mid`, `trapezoid`, `lower`, `upper` | Riemann rule | `riemann(...)` |
| `bands`, `plain`, `phase` | domain coloring style | complex functions |
| colormap name, `colors: c1..c2`, `reverse`, `range: lo..hi`, `range: full` | colors and color range | `heatmap(...)` (see [section 7](#7-functions-of-two-variables)) |
| `slider`, `slider: a..b`, `step: s` | slider | parameter lines |
| `play`, `duration: s`, `bounce` | slider animation | parameter lines |

Without a color, lines take the palette colors in order (set in the settings for dark and light mode).

---

## Settings

| Setting | Default | Effect |
| :--- | :--- | :--- |
| Theme mode | auto | dark, light or follow Obsidian |
| Auto-expand axes for extrema & points | on | grow the default window to show extrema, points and areas |
| Dark mode color order / Light mode color order | 6 colors each | color order for lines without a color |
| Default line style | solid | style of lines without a style modifier |
| Curve thickness (px) | 2.6 | line width |
| Code block keyword | `plot` | name of the code block |
| Interpret log(x) as base-10 | off | makes `log(x)` base 10 |
| Complex plot style | bands | default domain coloring style |
| Heatmap colormap | viridis | default colormap of `heatmap(f)` |
| Image resolution | 0.5 | pixels per graph unit (0.1–2) for heatmaps, regions and domain colorings, and the detail of implicit curves and contours; `resolution:` overrides it per block |
| Lower resolution while moving | on | slow plots draw coarser images while a slider moves or an animation plays, and sharpen when it stops; off: always full resolution |
| Show legend below graph | off | legend below the graph |
| Show hover coordinates | on | live coordinates under the cursor |
| Mark discontinuities | on | asymptote lines and jump/hole dots |
| Show export buttons | on | **Copy SVG** / **Copy PNG** on hover (math labels are exported as plain text) |
| Max graph width (px) | 0 (full width) | width cap in pixels |

The default window `[-15, 15] × [-5, 5]` has no control in the settings tab; it can only be changed in the plugin's `data.json` (`defaultXMin`, `defaultXMax`, `defaultYMin`, `defaultYMax`).
