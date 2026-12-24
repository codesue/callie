# Callie

Callie is a web component that makes the Python code blocks on a page runnable. Someone reading a post presses Run, edits the code, and runs it again without leaving the page.

<!-- The blocks load Callie from here. Bartleby has no setting for the page's head. -->

<link rel="stylesheet" href="callie/bartleby.css">
<link rel="stylesheet" href="looks/docs.css">
<link rel="stylesheet" href="looks/bare.css">
<script type="module" src="callie/callie.js"></script>

<callie-py label="Orbits">

```python
# Days each moon takes to circle Jupiter
moons = {
    "Io": 1.769,
    "Europa": 3.551,
    "Ganymede": 7.155,
    "Callisto": 16.689,
}

for name, days in moons.items():
    print(f"{name:<9}{days / moons['Io']:.2f}")
```

<pre slot="output"><samp>Io       1.00
Europa   2.01
Ganymede 4.04
Callisto 9.43</samp></pre>

</callie-py>

Three of Jupiter's four big moons keep a rhythm close to 1, 2, 4. Callisto doesn't. Try another planet's moons.

The code and its saved output are ordinary HTML, so they're here even if Python never loads. Python itself is a 6 MB download that starts the first time you press Run.

## Figures

Galileo watched these moons swing from side to side in 1610. This draws 20 nights of it with NumPy and Matplotlib, which add 13 MB.

<callie-py label="What Galileo saw" packages="numpy matplotlib">

```python
import matplotlib.pyplot as plt
import numpy as np

# Days for one orbit, and distance in Jupiter radii
moons = {
    "Io": (1.769, 5.9, "#f2a600"),
    "Europa": (3.551, 9.4, "#257de0"),
    "Ganymede": (7.155, 15.0, "#00b894"),
    "Callisto": (16.689, 26.3, "#ec4647"),
}
nights = np.linspace(0, 20, 1000)

fig, ax = plt.subplots(figsize=(7, 4.5))
for name, (days, distance, color) in moons.items():
    swing = distance * np.sin(2 * np.pi * nights / days)
    ax.plot(nights, swing, color=color, label=name)

ax.axhspan(-1, 1, color="black")  # Jupiter
ax.set(xlabel="Night", ylabel="Jupiter radii from Jupiter")
ax.margins(x=0)
ax.spines[["top", "right"]].set_visible(False)
fig.legend(loc="upper center", ncols=4, frameon=False)
```

<img slot="output" src="images/galileo.png" width="635" height="462" alt="Four waves over 20 nights, one for each moon, all crossing Jupiter in the middle. Io swings six radii out and is back in under two days. Callisto swings 26 radii out and takes almost 17.">

</callie-py>

## Shared variables

Blocks with the same session name share variables, and each says so. Run the first, then the second.

<callie-py label="Kepler's third law" session="kepler">

```python
def distance(days):
    """How far out a moon is, from Io's orbit."""
    return 5.9 * (days / 1.769) ** (2 / 3)
```

</callie-py>

<callie-py label="Callisto" session="kepler">

```python
round(distance(16.689), 1)
```

<pre slot="output"><samp>26.3</samp></pre>

</callie-py>

## Looks

The same block three ways. The first follows this page. The second has 15 lines of CSS, and the third has 11.

<callie-py label="Bartleby">

```python
days = 16.689  # one orbit
f"Callisto circles {365 / days:.0f} times a year"
```

<pre slot="output"><samp>'Callisto circles 22 times a year'</samp></pre>

</callie-py>

<callie-py class="docs" label="A docs site">

```python
days = 16.689  # one orbit
f"Callisto circles {365 / days:.0f} times a year"
```

<pre slot="output"><samp>'Callisto circles 22 times a year'</samp></pre>

</callie-py>

<callie-py bare label="Bare">

```python
days = 16.689  # one orbit
f"Callisto circles {365 / days:.0f} times a year"
```

<pre slot="output"><samp>'Callisto circles 22 times a year'</samp></pre>

</callie-py>

Every color, font, size, and radius is a property you can set. The [theming guide](https://github.com/codesue/callie/blob/main/docs/theming.md) lists them.

## PyTorch

An experiment: PyTorch running in your browser. It finds how a moon's distance depends on its orbit, and lands near Kepler's two thirds. PyTorch and what it needs add 47 MB to the first run, so try it on a good connection.

<callie-py label="Learning Kepler's third law" packages="wheels/torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl">

```python
import torch

# Days for one orbit, and distance in Jupiter radii
days = torch.tensor([1.769, 3.551, 7.155, 16.689]).log()
distance = torch.tensor([5.9, 9.4, 15.0, 26.3]).log()

power = torch.zeros(1, requires_grad=True)
start = torch.zeros(1, requires_grad=True)
optimizer = torch.optim.SGD([power, start], lr=0.1)

for step in range(1000):
    optimizer.zero_grad()
    loss = ((power * days + start - distance) ** 2).mean()
    loss.backward()
    optimizer.step()

print(f"distance ∝ days to the power {power.item():.3f}")
```

<pre slot="output"><samp>distance ∝ days to the power 0.666</samp></pre>

</callie-py>

This is an unofficial build. It doesn't have `torch.compile`, GPUs, or data loader workers. For regular PyTorch, a block can use a Jupyter server or start one with Binder, and it says so before any code leaves the browser. The [runtimes guide](https://github.com/codesue/callie/blob/main/docs/runtimes.md) covers both.

## Install

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie), put the files in `dist/` on your site, and load the script:

<!-- Bartleby's code blocks can't be scrolled from a keyboard in Safari without tabindex. -->

<pre tabindex="0"><code>&lt;script type="module" src="callie/callie.js"&gt;&lt;/script&gt;</code></pre>

## Usage

Wrap a code block, and list the packages it imports:

<pre tabindex="0"><code>&lt;callie-py packages="numpy"&gt;
  &lt;pre&gt;&lt;code&gt;import numpy as np
np.arange(3)&lt;/code&gt;&lt;/pre&gt;
&lt;/callie-py&gt;</code></pre>

In Markdown, leave a blank line inside the tags and use a fenced code block, as this page does. Shift+Enter runs a block, and Tab always moves on. The [README](https://github.com/codesue/callie#readme) has the rest.
