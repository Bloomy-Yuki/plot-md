<h1 align="center">QuickPlot</h1>
<p align="center">
  Blazing fast, lightweight SVG math plotter for Obsidian.
</p>

I built this because I take a lot of math notes and I couldn't find a **simple** and **fast** tool to sketch functions, points and shaded sets without clicking through menus or writing 20 lines of YAML for a simple function.
All you do is open a `plot` code block, type one expression per line, and get a clean vector plot

|               Functions               |                Points and vertical lines                |
| :-------------------------------------------------: | :--------------------------------------------: |
|  <img src="imgs/f2.png" width="90%"/>   | <img src="imgs/f3.png" width="90%"/> |
|               Areas and sets               |                Parametric curves                |
| <img src="imgs/f6.png" width="90%"/> |  <img src="imgs/f5.png" width="90%"/>  |



## Quick Example

<table>
  <thead>
    <tr>
      <th align="center">Snippet</th>
      <th align="center">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">
<pre><code class="language-plot">&#96;&#96;&#96;plot
0.05x^3 - 0.8x
ln(x)
2*cosx + sinx [dashed]
|0.4x| - 3 [dotted]
&#96;&#96;&#96;</code></pre>
      </td>
      <td align="center">
        <img src="imgs/f1.png" width="90%"/>
      </td>
    </tr>
  </tbody>
</table>

Each line gets plotted on the same axes and automatically cycles through a high-contrast color palette (**which adapts to Obsidian's Dark and Light themes**).

## What You Can Plot

### Functions
Write standard math expressions, you don't need `y =` or `f(x) =` (though they work too). Implicit multiplication (`2x`, `3sin(x)`), shorthand trig (`sinx`, `cosx`), absolute values (`|x|`), and comments (`//` or `#`) are all supported.

<table>
  <thead>
    <tr>
      <th align="center">Snippet</th>
      <th align="center">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">
<pre><code class="language-plot">&#96;&#96;&#96;plot
// These all work out of the box
x^2 - 4
sin^2(x) + 1
1/(x - 3)
&#96;&#96;&#96;</code></pre>
      </td>
      <td align="center">
        <img src="imgs/f2.png" width="90%"/>
      </td>
    </tr>
  </tbody>
</table>

### Points & Vertical Lines
Use `(x, y)` for points and `x = a` for vertical lines or asymptotes:

<table>
  <thead>
    <tr>
      <th align="center">Snippet</th>
      <th align="center">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">
<pre><code class="language-plot">&#96;&#96;&#96;plot
1/(x - 4) [cyan, "f(x)"]
x = 4 [gray, dashed, "x = 4"]
(0, -0.25) [red, "(0, -1/4)"]
&#96;&#96;&#96;</code></pre>
      </td>
      <td align="center">
        <img src="imgs/f3.png" width="90%"/>
      </td>
    </tr>
  </tbody>
</table>

### Areas & Sets (`area`)
`area()` draws a shaded region between two $x$-bounds (`a` and `b`, which can also be expressions like `-pi/2` or `sqrt(2)`). It accepts either **3 arguments** (between one curve and the $x$-axis) or **4 arguments** (trapped between two curves, in either order):

- **`area(f, a, b)`** — shades the area between $y = f(x)$ and the $x$-axis from $x = a$ to $x = b$.
- **`area(f, g, a, b)`** — shades the region bounded between $y = f(x)$ and $y = g(x)$ from $x = a$ to $x = b$.

> **Note:** `area()` only draws the shaded fill—if you also want a crisp outline stroke on the boundary curves, list those functions on their own lines as well.

<table>
  <thead>
    <tr>
      <th align="center">Snippet</th>
      <th align="center">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">
<pre><code class="language-plot">&#96;&#96;&#96;plot
// 1. Area between two curves: area(f, g, a, b)
x + 1
0.5x^2 - 1
area(x + 1, 0.5x^2 - 1, -1.24, 3.24) [purple, "S"]
(-1.24, -0.24) [red]
(3.24, 4.24) [red]

// 2. Or under a single curve: area(f, a, b)
area(sin(x), pi, 4pi) [cyan, "A"]
&#96;&#96;&#96;</code></pre>
      </td>
      <td align="center">
        <img src="imgs/f6.png" width="90%"/>
      </td>
    </tr>
  </tbody>
</table>

### Parametric Curves
Any `(x(t), y(t))` pair using `t` is treated as a parametric curve. By default $`t \in [0, 2\pi]`$, or you can pass a custom interval with `t: a..b`:

<table>
  <thead>
    <tr>
      <th align="center">Snippet</th>
      <th align="center">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">
<pre><code class="language-plot">&#96;&#96;&#96;plot
range: [-10, 10, -6, 6]
(6*cos(t), 4*sin(t)) [cyan, "Ellipse"]
(0.4*t*cos(t), 0.4*t*sin(t)) [amber, dashed, t: 0..4*pi]
&#96;&#96;&#96;</code></pre>
      </td>
      <td align="center">
        <img src="imgs/f5.png" width="90%"/>
      </td>
    </tr>
  </tbody>
</table>

## Styling & Labels

Add optional modifiers inside square brackets `[...]` at the end of any line, in whatever order you want:

| Modifier | Options | Example |
| :--- | :--- | :--- |
| **Color** | `red`, `cyan`, `purple`, `blue`, `green`, `orange`, `amber`, `yellow`, `pink`, `teal`, `gray`, or any `#hex` | `x^2 [cyan]` |
| **Line style** | `solid`, `dashed`, `dotted`, `dashdot` | `ln(x) [dashed]` |
| **Custom label** | Text in quotes (`"..."`) placed automatically near the curve/point | `x^2 + 2x ["f(x)"]` |
| **Auto label** | `label` uses the expression itself as the label | `cos(x) [label]` |
| **Label position** | `at: <x>` anchors the label at a specific $x$-coordinate | `x^2 ["f(x)", at: -2]` |

## Axes & Extra Features

- **Consistent default window:** Graphs start at `[-15, 15] × [-5, 5]` so plots across your notes keep the same scale and proportions.
- **Smart auto-expansion:** If a parabola's vertex, a point, or a shaded region falls outside the default window, the axes expand to fit it (while ignoring infinite periodic waves like $\sin(x)$ so they don't stretch the $x$-axis). You can also lock custom bounds manually with `range: [xMin, xMax, yMin, yMax]`.
- **LaTeX / TikZ styling:** Uses Computer Modern serif typography (`KaTeX_Main` / Latin Modern) so the plots match inline LaTeX math in Obsidian.
- Hover over any plot to inspect live `(x, y)` coordinates.

## Installation

1. Open **Settings → Community plugins** in Obsidian.
2. Turn off **Restricted mode**, click **Browse**, and search for **QuickPlot**.
3. Click **Install**, then **Enable**.

*(If installing manually or via BRAT, grab `main.js`, `manifest.json`, and `styles.css` from the latest GitHub release and place them in `<your-vault>/.obsidian/plugins/quickplot/`.)*
<<<<<<< Updated upstream
=======

>>>>>>> Stashed changes
