# PyTorch in the browser

Train a small PyTorch model on a web page, with nothing to install and no server. The page is an ordinary Callie block, and the model learns on the reader's computer.

The experiment isn't in Callie's npm package, and it will stop working one day. For PyTorch you can count on, [use a server](../../docs/runtimes.md#on-a-server).

## Try it

You need Node 22.18 or later, and Python for its small web server.

1. Build Callie, then download the PyTorch build. The script checks that it got the right file.

   ```sh
   git clone https://github.com/codesue/callie.git
   cd callie
   npm ci
   npm run build
   node experiments/pytorch/get-wheel.ts
   ```

2. Start a server in the same folder:

   ```sh
   python3 -m http.server
   ```

3. Open <http://localhost:8000/experiments/pytorch/> and press Run.

The output is `distance ∝ days to the power 0.666`. Kepler's third law says two thirds, and PyTorch learned it from four of Jupiter's moons.

On a fast connection, the first Run took 15 seconds. The next one took 0.3 seconds.

## How it works

PyTorch has no official build for browsers. This page uses [an unofficial build](https://github.com/mmtftr/pyodide-pytorch) of PyTorch 2.13.0. That project patches PyTorch's source, compiles it to WebAssembly in GitHub Actions, and runs 654 of PyTorch's own tests on the result.

Callie has no code for PyTorch. A block can list any wheel by its address, so [the page](index.html) lists this one:

```html
<callie-py packages="torch-2.13.0+pyodide314.0.2.r7-cp314-cp314-pyemscripten_2026_0_wasm32.whl">
```

The wheel is a 27 MB download, and the packages it needs add 20 MB. All of that is on top of Python. Unzipped, the wheel is 122 MB, and half of that is one file, `_C.so`.

GitHub doesn't let other sites read its downloads, so a page can't use the wheel from the release. You have to host it yourself.

## What works

I trained a small linear regression in the browser and in regular PyTorch 2.16.0. The losses, weight, and bias match to five decimal places.

I also ran some code without checking its numbers, and none of it raised an error: an LSTM, a transformer layer, `torch.linalg.solve`, `torch.func.vmap`, TorchScript, 16-bit floats, and saving and loading a model.

## Where it stops

| Limit | What happens |
| --- | --- |
| One thread | `torch.set_num_threads(2)` raises `RuntimeError` |
| No CUDA | `torch.cuda.is_available()` is `False`. The build has an early WebGPU backend, which I haven't tried. |
| No `torch.compile` | It raises `ModuleNotFoundError: No module named 'functorch'` |
| No data loader workers | `num_workers=1` raises `ModuleNotFoundError: No module named '_multiprocessing'`. Leave it at 0. |
| Memory | A 1 GB tensor fits, and a 3 GB one raises `RuntimeError` |

PyTorch is also much slower here. I ran [`timing.py`](timing.py) both ways on the same computer, with regular PyTorch held to one thread:

| What I timed | Regular | In Chromium | Times slower |
| --- | --- | --- | --- |
| Multiplying two 512 × 512 matrices | 1.6 ms | 70 ms | 44 |
| One training step of a small network, with a batch of 64 | 0.18 ms | 2.9 ms | 16 |
| A convolution over eight 64 × 64 images | 0.83 ms | 7.3 ms | 9 |

Each time is the middle of three runs. The build leaves out MKL and the other math libraries that regular PyTorch uses on a processor.

## When it will break

Nothing changes by itself, because the wheel and Callie's Pyodide are both exact versions. The wheel stops working when Callie moves to Pyodide 315, which has a new Python and a new platform. I tried the wheel on 315.0.0-alpha.3, and Pyodide's installer refused it:

```text
ValueError: Wheel was built with Emscripten vpyemscripten.2026.0 but Pyodide was built with Emscripten v6.0.5
```

The same steps work on Pyodide 314.0.8. Somebody has to rebuild the wheel for each new platform, and the build is one person's project.

## What else I tried

- [torchnative](https://pypi.org/project/torchnative/) 0.1.0b12 installs from PyPI and imports, but `mse_loss` raises `NotImplementedError`.
- [seo-rii/pyodide-libs](https://github.com/seo-rii/pyodide-libs) has no PyTorch of its own. It points to the same unofficial build.

## Why it isn't part of Callie

- I can't promise that it keeps working, because I don't make the build.
- 47 MB is a lot to ask of a reader, and a small network trains 16 times slower than it would outside the browser.
- Callie already loads wheels by address, so there's nothing to add.

## Before you try a newer build

Look for [a release](https://github.com/mmtftr/pyodide-pytorch/releases) made for the Pyodide that Callie uses. Change the wheel's name in `index.html`, and its name, address, and checksum in `get-wheel.ts`.

Then compare the new build with regular PyTorch. The test needs the packages in `test/requirements.txt`, and `CALLIE_PYTHON` set to the Python that has them, if that isn't your `python3`:

```sh
npx playwright test --config experiments/pytorch
```

CI doesn't run this test, so a problem here never holds up a release of Callie.
