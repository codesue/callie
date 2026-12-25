# Callie

The best way to understand code is to change it and see what happens. Most pages make that hard. You copy the example, set up Python somewhere else, and lose your place.

With Callie, you stay on the page. Press Run, change a number, and press Run again. The code runs in your browser, so there's no Python to install and no server to set up. Add Callie to your own blog or docs with one tag.

## Try it

Press Run to see where Jupiter's four largest moons are each night. Then change `nights` to watch for longer.

<!-- npm run site replaces these lines with the files in scripts/widgets/. -->

<div class="wide" data-widget="demo"></div>

## Markdown

If you write in Markdown with Astro or remark, you don't need the tag. Add Callie's plugin, then mark a Python code block `run` to give it a Run button.

<div class="wide" data-widget="markdown"></div>

## Steps

Break a long example into steps. Blocks with the same `session` share their variables, and one button runs them in order.

<callie-py session="orbits" label="Days for one orbit">

```python
io = 1.769
europa = 3.551
ganymede = 7.155
```

</callie-py>

Those are the days each moon takes to orbit Jupiter. To compare them, divide by Io's:

<callie-py session="orbits" label="How the orbits compare">

```python
print(f"Europa   {europa / io:.2f}")
print(f"Ganymede {ganymede / io:.2f}")
```

<pre slot="output"><samp>Europa   2.01
Ganymede 4.04</samp></pre>

</callie-py>

With the plugin, write `python run session=orbits`. This page uses tags, which you can see in [its source](https://raw.githubusercontent.com/codesue/callie/refs/heads/main/site/index.md).

## Notebooks

Already have a Jupyter notebook? The `callie` command turns it into a post, and keeps the output up to date.

<ul class="guides commands">
<li><code>callie import</code><span>Turns a notebook into Markdown or a web page, with its output saved under the code.</span></li>
<li><code>callie save</code><span>Runs your blocks and saves their output. You can add it to your build.</span></li>
<li><code>callie save --check</code><span>Changes nothing, and fails if a saved output is out of date. Good for your tests.</span></li>
</ul>

## Install

Callie isn't on npm yet. For now, build it from [the repo](https://github.com/codesue/callie) and put its `dist/` folder on your site as `callie/`. [The README](https://github.com/codesue/callie#install) has the steps.

<ul class="guides">
<li><a href="https://github.com/codesue/callie#usage">Usage</a><span>Write a block, save its output, or share variables between blocks.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/markdown.md">Markdown</a><span>Set up Astro or remark, then use plain code blocks.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/command.md">Command</a><span>Save output, or start from a notebook.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/theming.md">Theming</a><span>Change a color or two, or start from scratch.</span></li>
<li><a href="https://github.com/codesue/callie/blob/main/docs/runtimes.md">Runtimes</a><span>Add packages, load data, or run the code on a Jupyter or Binder server.</span></li>
</ul>
