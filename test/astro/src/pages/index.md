---
layout: ../layouts/Page.astro
title: Moons
---

A list can have a block in it:

- Callisto

  ```python run label="In a list"
  365 // 16.689
  ```

  ```output
  21.0
  ```

```python run session=moons label="First"
days = {"Io": 1.769}
print("\"a\" -- <b>", days)
```

```output
"a" -- <b> {'Io': 1.769}
```

<picture slot="output">
<source srcset="/dark.svg" media="(prefers-color-scheme: dark)">
<img src="/light.svg" width="30" height="20" alt="A square">
</picture>

```python run session=moons label="Second"
days["Io"]
```

```python
print("not a block")
```
