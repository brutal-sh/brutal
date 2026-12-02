---
title: useEffectsControls
description: Effects-panel helpers for shadows, blurs, expansion state, and scrub/commit flows.
---

# useEffectsControls

`useEffectsControls()` is the effects-property composable used by effects panels.

It provides helpers for:

- default effects
- shadow vs blur logic
- expanded item state
- scrub-preview editing
- commit-on-finish updates
- cancellation of uncommitted edits
- effect type and color changes

## Usage

```ts
import { useEffectsControls } from '@open-pencil/vue/controls/effects'

const effects = useEffectsControls()
```

## Basic example

```ts
const { effectOptions, createDefaultEffect, toggleExpand, scrubEffect, commitEffect } = useEffectsControls()
```

## Practical examples

### Add a default effect

```ts
const effect = effects.createDefaultEffect()
```

### Preview scrub changes, then commit

```ts
effects.scrubEffect(index, { radius: 12 })
effects.commitEffect(index, { radius: 12 })
```

Call `effects.cancelEffect()` when the field cancels the edit. An editor-backed
preview restores the original effect on each layer and leaves its Undo history intact.

## Related APIs

- [PropertyListRoot](../components/property-list-root)
