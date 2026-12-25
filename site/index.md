# Callie

Trying a Python example usually means leaving the page, setting up Python, and pasting the code in. With Callie, readers press Run.

They can change the code and run it again, right on your page. It runs in their browser, so they have nothing to install and you have no server to set up.

<!-- The blocks load Callie from here. Bartleby has no setting for the page's head. -->

<link rel="stylesheet" href="demo.css">
<script type="module" src="callie/callie.js"></script>
<script type="module" src="demo.js"></script>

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

For each trip Ganymede makes, Europa makes two and Io makes four.

Python is a 6 MB download, and it waits until you press Run.

## Make it yours

Pick a look, an accent, and a theme. The HTML underneath is what you'd write.

<!-- npm run site replaces this line with scripts/widgets/demo.html. -->

<div class="wide" data-widget="demo"></div>

## Install

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie) and put its `dist/` folder on your site as `callie/`.

<ul class="guides">
<li><a href="https://github.com/codesue/callie#usage">Usage</a><span>Saved output, shared variables, and every attribute.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/theming.md">Theming</a><span>Every property and part you can style.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/runtimes.md">Runtimes</a><span>Packages, PyTorch, and running on a Jupyter or Binder server instead.</span></li>
</ul>
