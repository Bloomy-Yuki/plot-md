# Plot MD: test view

Open this file inside an Obsidian vault with the plugin enabled to check every feature at once. Each block says what you should see. On GitHub the blocks show as plain code.

**1. Default window, default style.** Three zeros on the unit circle, each surrounded by tight rings; every hue appears once around each zero. Axes have equal scale, imaginary ticks read `−i`, `i`.

```plot
z^3 - 1
```

**2. Zeros vs. poles (`plain`).** Black spot at $z = 1$, white spots at $-\tfrac12 \pm \tfrac{\sqrt3}{2}i$, dark red far to the right (since $f(z) \approx 1/z$ there).

```plot
f(z) = (z - 1)/(z^2 + z + 1) [plain]
```

**3. Pole of order 2 vs. simple zero (`phase`).** Around $z = i$ the colors cycle twice (in reverse); around $z = -1$ once.

```plot
(z + 1)/(z - i)^2 [phase]
(0, 1) [white, "pole, order 2"]
(-1, 0) [white, "zero"]
```

**4. Custom wide window.** Zeros of $\sin$ at $-2\pi, -\pi, 0, \pi, 2\pi$; graph is a short strip, ticks every 2 on the real axis.

```plot
range: [-6.5, 6.5, -2, 2]
w = sinz
```

**5. Overlays.** Dashed white unit circle drawn on top of the branch cut of $\sqrt z$ (color jumps across the negative real axis).

```plot
sqrt(z)
(cos(t), sin(t)) [white, dashed]
x = -1 [gray, dotted]
```

**6. Square window, essential singularity.** Bands pile up infinitely at $0$; graph is square.

```plot
range: [-1, 1, -1, 1]
exp(1/z) [phase]
```

**7. Shorthand syntax.** `2z`, `3i`, `|z|`, `e^z` and `conj` all parse; no error box.

```plot
e^z + 2z - 3i + |z| * conj(z) / 10
```

**8. Errors.** Expect one red error line saying only one complex function can be drawn per block, and the plot of $z^2$ above it.

```plot
z^2
1/z
```

**9. Typo.** Expect an error box `Undefined function foo` and an empty real-valued grid.

```plot
z^2 + foo(z)
```

**10. Real plots unchanged.** A normal $[-15, 15] \times [-5, 5]$ graph with no color background.

```plot
x^2 - 4
1/(x - 3) [dashed]
(2, 0) [red]
```

**11. ODE vs. exact solution.** The solid red solution of $y' = -2xy$, $y(0) = 1$ lies exactly on the dotted $e^{-x^2}$.

```plot
range: [-3, 3, -0.5, 1.5]
dy/dx = -2 x y, y(0) = 1 [red, "Gaussian"]
exp(-x^2) [dotted]
```

**12. Logistic equation with slope field.** Curves from $y(0) = 0.1$ and $y(0) = 2$ both approach $y = 1$; the one from $y(0) = -0.05$ falls away. Short segments along $y = 0$ and $y = 1$ are flat.

```plot
range: [-6, 6, -1, 3]
y' = y(1 - y), y(0) = 0.1, y(0) = 2, y(0) = -0.05 [field]
```

**13. Blow-up.** $y = 1/(1 - x)$ shoots up and stops at the asymptote $x = 1$; it is not continued on the other side.

```plot
range: [-4, 4, -1, 6]
y' = y^2, y(0) = 1 [field]
x = 1 [gray, dotted]
```

**14. Second order.** Damped oscillator: shrinking waves to the right of $x = 0$, growing ones to the left.

```plot
y'' = -y - 0.2 y', y(0) = 1, y'(0) = 0
```

**15. ODE errors.** Two red error lines: the second-order equation is missing $y'(0)$, and `[field]` is refused for a second-order equation.

```plot
y'' = -y, y(0) = 1
y'' = -y, y(0) = 0, y'(0) = 1 [field]
```

**16. Implicit curves.** A circle of radius 2, the two pieces of $y^2 = x^3 - x$ (an oval and an open branch), a sideways parabola, and the two branches of the hyperbola $xy = 1$.

```plot
range: [-4, 4, -3, 3]
x^2 + y^2 = 4
y^2 = x^3 - x [red]
x = y^2 - 3 [green]
x y = 1 [purple]
```

**17. Regions.** A blue disc with a dashed edge (strict `<`) and everything above $\sin x$ in green with a solid edge (`>=`); the overlap is darker.

```plot
range: [-4, 4, -3, 3]
x^2 + y^2 < 4
y >= sin(x) [green]
```

**18. Derivatives and tangent.** $f = x^3 - 3x$, its dashed derivative crossing zero at $x = \pm1$ (where $f$ has its extrema), the amber tangent touching $f$ at $x = 1.5$, and the dotted second derivative, a straight line through the origin.

```plot
range: [-3, 3, -4, 6]
f(x) = x^3 - 3x ["f"]
f'(x) [dashed, "f'"]
f''(x) [dotted]
tangent(f, 1.5) [amber]
```

**19. Taylor polynomials.** Degrees 3, 7 and 11 of $\sin$ at 0, each hugging the dotted sine on a wider interval. The last line uses the Cauchy-integral fallback for $\Gamma$ and should follow the dotted $\Gamma$ near $x = 2$.

```plot
range: [-7, 7, -3, 3]
sin(x) [dotted, gray]
taylor(sin(x), 0, 3)
taylor(sin(x), 0, 7)
taylor(sin(x), 0, 11)
```

```plot
range: [0.2, 4, -1, 4]
gamma(x) [dotted, gray]
taylor(gamma(x), 2, 4)
```

**20. `d/dx` and inline comments.** The derivative of $x^2 \sin x$; the comment after `//` is ignored.

```plot
d/dx(x^2 sin(x)) // = 2x sin x + x^2 cos x
2x sin(x) + x^2 cos(x) [dotted, gray]
```

**21. Riemann sums.** Eight left rectangles under $x^2$ and the label `left sum ≈ 2.1875`. Change `left` to `upper` and it reads `≈ 3.1875`.

```plot
range: [-0.5, 2.5, -0.5, 4.5]
riemann(x^2, 0, 2, 8) [left]
x^2
```

**22. Sliders.** Two sliders above the plot. Dragging `a` changes the frequency, `n` the degree of the dashed Taylor polynomial.

```plot
a = 1 [slider: 0..5, step: 0.1]
n = 3 [slider: 0..15, step: 1]
sin(a x)
taylor(sin(a x), 0, n) [dashed]
```

**23. Polar curves.** A cardioid through the origin and a red spiral making three turns.

```plot
range: [-3, 3, -2, 2]
r = 1 + cos(θ)
r = θ/6 [θ: 0..6pi, red]
```

**24. Phase portrait.** The pendulum: closed orbits around the origin, a wavy orbit above the separatrix moving right, and faint direction arrows.

```plot
range: [-7, 7, -3.2, 3.2]
x' = y, y' = -sin(x), (0.5, 0), (2, 0), (3.1, 0.05), (-6.5, 2.2) [field]
```

**25. Vector fields.** Blue arrows circling the origin, growing outwards; red arrows of equal length pointing away from it.

```plot
range: [-3, 3, -2, 2]
field(-y, x)
field(x, y) [unit, red]
```

**26. Contours and heatmap.** Hyperbolas labelled with their levels; below, a viridis checkerboard with a color bar and white zero lines on the cell edges.

```plot
range: [-3, 3, -2, 2]
contour(x^2 - y^2)
```

```plot
range: [-6, 6, -3, 3]
heatmap(sin(x) cos(y))
contour(sin(x) cos(y)) [red]
```

**26b. Heatmap colors.** First: magma, flipped (bright low values). Second: a diverging blue–white–red map with the fixed range $[-1, 1]$, so white marks zero; the slider changes the frequency without changing the scale.

```plot
range: [-3, 3, -3, 3]
heatmap(exp(-(x^2 + y^2))) [magma, reverse]
```

```plot
range: [-3, 3, -3, 3]
k = 1 [slider: 0.5..3, play, bounce]
heatmap(sin(k x y)) [colors: blue..white..red, range: -1..1]
```

**27. Conformal grids.** $z^2$ maps the square to a lens of orthogonal parabolas; $e^z$ maps a strip to circles and rays. Imaginary ticks read `i`.

```plot
grid(z^2)
```

```plot
grid(exp(z), -1, 1, -pi, pi, 12)
```

**28. Special functions.** $B(x, 2) = 1/(x(x+1))$ (0.5 at $x = 1$) and $\operatorname{erf}$; then the domain coloring of $\operatorname{erf}(z)$ with zeros at $0$ and near $\pm1.45 \pm 1.88i$.

```plot
range: [-0.5, 4, -1.5, 3]
beta(x, 2) ["B(x, 2)"]
erf(x) ["erf"]
```

```plot
range: [-3, 3, -2.5, 2.5]
erf(z)
```

**29. Errors.** Five red lines: `g'` without a definition, `taylor` of $|x|$ at its kink, a reversed Riemann interval, a non-autonomous system, and a chained inequality.

```plot
g'(x)
taylor(abs(x), 0, 3)
riemann(x^2, 2, 0, 4)
x' = y, y' = -x + t
x < y < 2
```

**30. Equal aspect and π ticks.** A round circle of radius 2 with a red cardioid inside, in a graph about 0.6 times as tall as wide. Below, $\sin$ and $\cos$ with ticks $-2\pi, -3\pi/2, \dots, 2\pi$; the curves cross the axis exactly at the ticks.

```plot
aspect: equal
range: [-3, 3, -2, 2]
x^2 + y^2 = 4
r = 1 + cos(θ) [red]
```

```plot
ticks: pi
range: [-7, 7, -1.5, 1.5]
sin(x)
cos(x)
```

**31. Log axes.** First: $e^x$ is a straight line, $x^3$ bends; decade ticks $0.01 \dots 10^5$ on the left. Second (log–log): three straight lines of slopes $2$, $\tfrac12$ and $-1$ crossing at $(1, 1)$, labelled with rendered math.

```plot
log: y
range: [0, 10, 0.01, 100000]
exp(x) ["$e^x$"]
x^3 ["$x^3$"]
```

```plot
log: xy
x^2 ["$x^2$"]
sqrt(x) ["$\sqrt{x}$"]
1/x ["$1/x$"]
```

**32. Titles and axis labels.** Heading "Free fall: $h(t)$" above the graph, $t$ (s) at the right end of the $x$-axis, $h$ (m) at the top of the $y$-axis, all with real math.

```plot
title: Free fall: $h(t) = 125 - 4.9t^2$
xlabel: $t$ (s)
ylabel: $h$ (m)
range: [-0.5, 5.5, -10, 130]
125 - 4.9x^2
```

**33. Roots, extrema, inflection points, intersections.** Zeros at $\pm1.732$ and $0$, a red maximum $(-1, 2)$ and minimum $(1, -2)$, the green inflection point at the origin (one label for it). Below: the intersection of $\cos x$ and $x$ at $(0.7391, 0.7391)$.

```plot
range: [-3, 3, -4, 4]
f(x) = x^3 - 3x
roots(f)
extrema(f) [red]
inflections(f) [green]
```

```plot
range: [-2, 3, -1.5, 2]
cos(x)
x
intersect(cos(x), x) [amber]
```

**34. Integrals.** The antiderivative of $\cos$ starting at $0$ is $\sin$ (solid, with a dot at the origin); the green area from $0$ to $1.5$ is labelled `∫ ≈ 0.997495` $= \sin 1.5$.

```plot
range: [-7, 7, -2, 2]
cos(x) [dotted]
integral(cos(x), 0)
integral(cos(x), 0, 1.5) [green]
```

**35. Piecewise.** $-x$ on the left, a parabola on $[0, 2)$ ending in an open dot at $(2, 4)$, then the constant $1$ starting with a filled dot at $(2, 1)$. Below: the line $y = x$ with an open dot at $(1, 1)$ and a filled dot at $(1, 3)$.

```plot
range: [-3, 4, -1, 5]
{x < 0: -x, 0 <= x < 2: x^2, 1}
```

```plot
range: [-2, 4, -2, 4]
f(x) = {x == 1: 3, x}
```

**36. Discontinuities.** Dashed asymptotes at $x = 3$ and at every pole of $\tan$; open dots at $(0, 1)$ for $\sin(x)/x$ and at $(-1, -2)$ for $(x^2 - 1)/(x + 1)$. Below: the steps of $\lfloor x \rfloor$, filled on the left end, open on the right.

```plot
range: [-6, 6, -5, 5]
1/(x-3)
tan(x) [green]
sin(x)/x [red]
(x^2-1)/(x+1) [purple]
```

```plot
range: [-4, 4, -4, 4]
floor(x)
```

**37. Errors.** Two red lines: an unknown log axis and a log axis with a negative range; the line $y = x$ is drawn with linear axes. Below: one red line, because `aspect: equal` can't be combined with log axes; the plot keeps its log axis.

```plot
log: q
range: [-1, 1, -1, 1]
log: y
x
```

```plot
log: y
aspect: equal
exp(x)
```

**38. Animated sliders.** A ▶ button next to each slider. Pressing the first sweeps $a$ from 0 to 30 in 20 s: the point traces $\zeta(\tfrac12 + ai)$ while the gray curve grows behind it, passing through the origin at the zeros $a \approx 14.13, 21.02, 25.01$, then jumps back to 0. The second goes back and forth between 0.5 and 4, changing the frequency of the sine; the button shows ⏸ while playing.

```plot
a = 0 [slider: 0..30, step: 0.05, play, duration: 20s]
(re(zeta(1/2 + a*i)), im(zeta(1/2 + a*i)))
(re(zeta(1/2 + t*i)), im(zeta(1/2 + t*i))) [t: 0..a, gray]
```

```plot
k = 1 [slider: 0.5..4, bounce, duration: 3s]
sin(k x)
```

**39. Hidden axes and grid.** First: only the sine curve, no axes, ticks, numbers or grid lines. Second: the $x$-axis with its ticks and the name $t$, but no $y$-axis (and no $h$) and no grid. Third: a heatmap with no axes, but with its color bar.

```plot
axes: off
grid: off
sin(x)
```

```plot
axes: x
grid: off
xlabel: $t$
ylabel: $h$
sin(x)
```

```plot
axes: off
grid: off
aspect: equal
range: [-3, 3, -1.5, 1.5]
heatmap(sin(3x) cos(3y))
```

**40. Definitions with let.** First: a ring pattern $e^{-r^2} \cos(k r)$ in a heatmap, from a let variable and a two-argument let function; the slider $k$ changes the number of rings, and no extra curves are drawn. Second: red error lines for `let sin = 3` (a built-in name) and `G(1, 2)` (wrong number of arguments), while `G(x)` draws the parabola $y = x^2$ and the legend label reads `G(x)`.

```plot
k = 4 [slider: 1..10]
let r2 = x^2 + y^2
let bump(u, w) = exp(-u / w^2)
aspect: equal
range: [-3, 3, -2, 2]
heatmap(bump(r2, 1.5) cos(k sqrt(r2)))
```

```plot
let G(u) = u^2
let sin = 3
G(1, 2)
G(x) [label]
```


**41. Conditionals, products and expression ranges.** The window runs from $-2\pi$ to $2\pi$ (ticks at the usual numbers). Red: $|x|$ written as `x > 0 ? x : -x`. Cyan: the recursive `f(x) = x < 1 ? 1 : x f(x - 1)`: $1$ left of $x = 1$, then $x$ up to $x = 2$ (on top of the red line), then $x(x - 1)$, leaving the window at $x = 3$. Purple: $0.5 \sin(\pi (x - 1))$ with a space before the parenthesis, a wave through $x = 1$. Green: the line $y = 2.5 \cdot 10^{-3} x - 3$, almost flat at $y = -3$. No error lines.

```plot
range: [-2pi, 2pi, -4, 6]
x > 0 ? x : -x
f(x) = x < 1 ? 1 : x f(x - 1)
0.5 sin(pi (x - 1))
2.5e-3 x - 3
```

**42. Interference of two point sources (animation).** Two sources at $(\pm 2, 0)$; the slider $a$ is time. Dark hyperbolas where the waves cancel stay put while bright wave fronts move outwards along the bright bands. Press ▶: the animation stays smooth (half-resolution frames while it moves) and the picture sharpens a moment after pausing.

```plot
grid: off
axes: off
aspect: equal
range: [-5, 5, -5, 5]
a = 0 [slider: 0..2, step: 0.01, play]
let r1 = sqrt((x - 2)^2 + y^2)
let r2 = sqrt((x + 2)^2 + y^2)
heatmap((cos(pi (r1 - a)) + cos(pi (r2 - a)))^2) [range: 0..4, magma]
```

**43. Resolution.** The same heatmap three times: `resolution: low` is visibly blocky, the default is smooth at normal size, and `resolution: max` stays sharp when zoomed in or copied with **Copy PNG**. The fourth block shows a red error line for `resolution: 5`.

```plot
resolution: low
range: [-3, 3, -2, 2]
heatmap(sin(3x) cos(3y)) [magma]
```

```plot
range: [-3, 3, -2, 2]
heatmap(sin(3x) cos(3y)) [magma]
```

```plot
resolution: max
range: [-3, 3, -2, 2]
heatmap(sin(3x) cos(3y)) [magma]
```

```plot
resolution: 5
sin(x)
```

**44. Text and live values.** First: the title reads "Interference, $d = 2.0$"; the orange label "max over $t$" sits right of the point $(4, 4.5)$, next to the dashed orange envelope; the gray text at the top shows the path difference at $x = 3$ on the screen, $-2.67$ (2 decimals), and "screen" sits above the line $y = 3$ at its left end. Move $d$ or press ▶: the title, the value and the envelope change together. Second: six letters around $(0, 0)$: C on the point, A above, B below, L left, R right, and AR above right, plus a red $\sin x$ label at $(-2, 1.5)$ and a cyan one placed on the curve at $x = 1$ with `at: 1`. Third: three red error lines, for `\val{x}` (no single value, so the sine is not drawn), `text(1, 2, nope)` (text without quotes) and the title's `\val{q}` (unknown name); the title shows its text unchanged, and `text(0, 0, ...)` shows $2\pi \approx 6.283$.

```plot
range: [-6, 6, -1, 6]
title: Interference, $d = \val{d, 1}$
d = 2 [slider: 0..5, play]
let r1 = sqrt((x - d)^2 + 9)
let r2 = sqrt((x + d)^2 + 9)
4 cos((r1 - r2)/2)^2 + 3 [orange, dashed, "max over $t$", at: (4, 4.5), right]
y = 3
text(0, 5.5, "path difference at $x = 3$: $\val{sqrt((3 - d)^2 + 9) - sqrt((3 + d)^2 + 9), 2}$") [gray]
text(-6, 3, "screen") [above, right]
```

```plot
range: [-4, 4, -2, 2]
(0, 0)
text(0, 0, "C")
text(0, 0, "A") [above]
text(0, 0, "B") [below]
text(0, 0, "L") [left]
text(0, 0, "R") [right]
text(0, 0, "AR") [above, right]
sin(x) ["$\sin x$", at: (-2, 1.5), red]
cos(x) ["$\cos x$", at: 1, cyan]
```

```plot
range: [-5, 5, -5, 5]
title: $\val{q}$
sin(x) ["\val{x}"]
text(1, 2, nope)
text(0, 0, "$2\pi \approx \val{2 pi, 3}$")
```

**45. Sums, products and sequences.** First: with $n = 10$ a blue square-wave approximation with small overshoots at the jumps, and a dashed curve that follows $e^x$ on the left and leaves the window on the right; drag $n$ or press ▶ and the wave gets squarer. The title shows $\sum_{k=1}^{10} k^2 = 385$ and $10! = 3628800$. Second: six red points on the y-axis at $0, 1, 3, 6, 10, 15$ (the triangular numbers), five orange points $(n, 1/n)$ labelled $a_1 \dots a_5$ (the point $n = 0$ is left out, with no error), three sine curves with their own labels $\sin(1 x)$, $\sin(2 x)$, $\sin(3 x)$ and a 3×2 grid of gray points, with one legend entry per line. Third: red error lines for a missing upper bound, $x$ as an index, too many terms, an unknown name in a seq, and too many objects.

```plot
n = 10 [slider: 1..50, step: 1, play]
title: $\sum_{k=1}^{10} k^2 = \val{sum(k^2, k: 1..10)}$, $10! = \val{prod(k, k: 1..10)}$
range: [-6, 6, -2, 4]
sum(sin((2k - 1) x)/(2k - 1), k: 1..n)
sum(x^k/k!, k: 0..n) [dashed]
```

```plot
range: [-1, 7, -2, 16]
seq((0,sum(k,k:0..n)),n:0..5) [red]
seq((n, 1/n), n: 0..5) [orange, "$a_{\val{n}}$"]
seq(sin(n x), n: 1..3) [label]
seq(seq((4 + m/2, 10 + n), m: 1..3), n: 1..2) [gray]
```

```plot
sum(k, k: 1..)
sum(x, x: 1..3)
sum(k, k: 1..1e7)
seq((n, q), n: 1..3)
seq((n, n), n: 1..5000)
```

**46. Recursive definitions.** First: eleven red points on the Fibonacci numbers $0, 1, 1, 2, 3, 5, \dots, 55$; the title shows $F_{30} = 832040$ and the ratio $F_{1000}/F_{999} = 1.6180339887$. Second: the logistic map, 61 points that settle on one value at $c = 2.8$; drag $c$ or press ▶ to see them split into 2, 4, … values and turn chaotic. Third: Pascal's triangle as text, rows $0$ to $6$ (the bottom row reads 1 6 15 20 15 6 1), from a nested `seq` with a two-parameter recursion. Fourth: a staircase $F_{\lfloor x \rfloor}$ for $x \ge 0$ (nothing for negative $x$, without an error), the blue curve $\sum F_k x^k / k!$ and its dashed derivative. Fifth: red error lines for a recursion without a start (on the `seq` line), `x` in a definition, a name defined twice, and `sin` as a name.

```plot
title: $F_{30} = \val{a(30)}$, $F_{1000}/F_{999} = \val{a(1000)/a(999), 10}$
range: [-1, 11, -5, 60]
a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1
seq((n, a(n)), n: 0..10) [red]
```

```plot
c = 2.8 [slider: 2.5..4, step: 0.01, play]
range: [-1, 61, 0, 1]
u(n + 1) = c u(n) (1 - u(n)), u(0) = 0.2
seq((n, u(n)), n: 0..60) [red]
```

```plot
range: [-4, 4, -6.5, 0.5]
axes: off
grid: off
C(n, k) = k == 0 or k == n ? 1 : C(n - 1, k - 1) + C(n - 1, k)
seq(seq(text(k - n/2, -n, "\val{C(n, k)}"), k: 0..n), n: 0..6)
```

```plot
range: [-4, 6, -2, 15]
a(n) = a(n - 1) + a(n - 2), a(0) = 0, a(1) = 1
a(floor(x)) [orange]
sum(a(k) x^k / k!, k: 0..20) [blue]
d/dx(sum(a(k) x^k / k!, k: 0..20)) [blue, dashed]
```

```plot
b(n) = b(n - 1) + 1
seq((n, b(n)), n: 0..3)
d(n) = d(n - 1) + x, d(0) = 1
e2(n) = 1
e2(n) = 2
sin(n) = 2
```

**47. Mandelbrot and Julia sets.** First: the Mandelbrot set in black-violet-yellow (magma), the main cardioid and the disc to its left bright, thin filaments around them; about half a second to draw. Second: the same set from the complex form, with the same picture. Third: a Julia set for $c = k + 0.156i$; drag $k$ to change its shape (connected near $k = -0.8$, dust for $k > 0.3$). Fourth: a deep zoom near $-0.745 + 0.113i$ with 1000 steps, spirals in turbo colors (a few seconds). Fifth: a red error line on the `text` line for an endless loop, `\val{f(1, 0)}`, after 100000 steps, without freezing.

```plot
range: [-2.2, 0.8, -1.2, 1.2]
aspect: equal
esc(n, a, b, u, v) = n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)
heatmap(100 - esc(100, x, y, 0, 0)) [magma]
```

```plot
range: [-2.2, 0.8, -1.2, 1.2]
aspect: equal
esc(n, c, z) = n == 0 or abs(z) > 2 ? n : esc(n - 1, c, z^2 + c)
heatmap(100 - esc(100, x + i y, 0)) [magma]
```

```plot
k = -0.8 [slider: -1..0.4, step: 0.01]
range: [-1.6, 1.6, -1, 1]
aspect: equal
esc(n, a, b, u, v) = n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)
heatmap(60 - esc(60, k, 0.156, x, y)) [magma]
```

```plot
range: [-0.7454, -0.7446, 0.1126, 0.1132]
aspect: equal
esc(n, a, b, u, v) = n == 0 or u^2 + v^2 > 4 ? n : esc(n - 1, a, b, u^2 - v^2 + a, 2 u v + b)
heatmap(1000 - esc(1000, x, y, 0, 0)) [turbo]
```

```plot
f(n, k) = f(n + 1, k)
text(0, 0, "\val{f(1, 0)}")
```

**48. Random numbers.** First: a random walk of unit steps. At $N = 0$ only a red dot at the origin; press ▶ and a blue dot appears per tick, each one unit from the previous, while the earlier dots stay where they are. At $N = 100$ the red dot is near $(-4.2, 5.2)$, at $N = 300$ near $(-0.1, -3.9)$; the walk stays inside the window. Closing and reopening the note gives the same walk (`seed: 162`). Second: two walks over 100 steps: blue ±1 coin flips between $-5$ and $10$, ending at $0$; orange Gaussian steps between about $-7.1$ and $6.3$, ending near $-5.3$. Third: a cloud of 200 blue points around the origin; press ▶ and it is redrawn every tick; pause, drag back to $k = 0$, and the first cloud comes back. Fourth: a grid of gray squares that stays put, and a noisy orange sine that changes at every tick; the title shows $a$ between 1 and 3, which changes at every tick too, and the dashed curve $a \sin x$ follows it. Reopening the note gives other squares and other numbers (no `seed:`). Fifth: red error lines for `seed: abc`, `noise()`, `randomInt()` and `random(1, 2, 3)`.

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

```plot
seed: 4
range: [0, 100, -12, 12]
S(n) = S(n - 1) + (noise(n) < 0.5 ? -1 : 1), S(0) = 0
B(n) = B(n - 1) + gnoise(n), B(0) = 0
seq((n, S(n)), n: 0..100) [blue]
seq((n, B(n)), n: 0..100) [orange]
```

```plot
range: [-4, 4, -3, 3]
aspect: equal
k = 0 [slider: 0..100, step: 1, play]
seq((randn(), randn()), n: 1..200) [blue]
```

```plot
range: [-6, 6, -4, 4]
k = 0 [slider: 0..100, step: 1, play]
a = random(1, 3)
title: $a = \val{a, 3}$
heatmap(noise(floor(x), floor(y))) [grayscale, range: 0..1]
sin(x) + 0.15 randn() [orange]
a sin(x) [dashed]
```

```plot
seed: abc
a = noise()
randomInt() + x
random(1, 2, 3)
```
