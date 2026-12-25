# Callie

Trying a Python example usually means leaving the page, setting up Python, and pasting the code in. With Callie, readers press Run.

They can change the code and run it again, right on your page. It runs in their browser, so they have nothing to install and you have no server to set up.

<!-- The blocks load Callie from here. Bartleby has no setting for the page's head. -->

<link rel="stylesheet" href="demo.css">
<script type="module" src="callie/callie.js"></script>
<script type="module" src="demo.js"></script>

<figure>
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
<figcaption>Python is a 6 MB download, and it waits until you press Run.</figcaption>
</figure>

## Try it

Change a number and press Run. Then pick a look, an accent, and a theme.

<!-- npm run site replaces this line with scripts/widgets/demo.html. -->

<div class="wide" data-widget="demo"></div>

## Install

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie) and put its `dist/` folder on your site as `callie/`.

<ul class="guides">
<li><a href="https://github.com/codesue/callie#usage">Usage</a><span>Write a block, save its output, or share variables between blocks.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/theming.md">Theming</a><span>Change a color or two, or start from scratch.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/runtimes.md">Runtimes</a><span>Add packages, try PyTorch, or run the code on a Jupyter or Binder server.</span></li>
</ul>
