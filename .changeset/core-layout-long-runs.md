---
'@canvasforge/core': patch
---

`layoutText` breaks long runs without break opportunities (a URL, base64) in linear time: it was measuring the rest of the run once per line, so a 20,000-character run took seconds in the browser. Line breaks are unchanged, including with contextual shaping (Arabic, Urdu) where appending text makes a measurement narrower. The `TextMeasurer` contract now states the bound this relies on: appending text never takes away more than half a width.
