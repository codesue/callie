# The Binder environment

A free server for trying Callie with regular PyTorch, on [Binder](https://mybinder.org). It has CPU PyTorch 2.16.0, NumPy, and Matplotlib on Python 3.13.

To use it in a block of your own:

```html
<callie-py binder="codesue/callie">
```

To try it from this repo:

1. Start the development server:

   ```sh
   npm ci
   npm run dev
   ```

2. Open <http://localhost:4173/binder.html>.
3. Press Run, then agree to send the code. After 15 minutes, Callie gives up waiting, but Binder keeps building, so press Run again.
4. Check that the output says `2.16.0+cpu` and shows a loss near zero.

On mybinder.org, the first run took 3.5 minutes, and 2.5 of them were the build. Running the block again took 1.5 seconds. A small training run and a figure used at most 381 MB of memory, and a server has at least 1 GB.
