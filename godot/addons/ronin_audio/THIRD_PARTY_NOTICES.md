# Third-party notices: Ronin Audio Godot addon

This folder (`addons/ronin_audio/`) holds no third-party code, data or assets. Every file in it is Ronin
Audio's own work, licensed under the MIT licence in [LICENSE](LICENSE).

## What the addon needs but does not contain

* **Godot Engine** 4.5 (MIT, https://godotengine.org): the addon is GDScript and runs inside the game that
  uses it. No part of Godot is copied into this folder.

## Algorithms and references

These were implemented from their published descriptions. No code was copied.

* **xoshiro128\*\*** random number generator (`rprng.gd`): David Blackman and Sebastiano Vigna (2018). The
  reference C code is public domain.
* **lowbias32** integer hash, used for seeding (`rprng.gd`): Chris Wellons (public domain).
* **Pink noise** (`rrender.gd`): a three-pole approximation after Paul Kellet's published "economy"
  pinking filter.
* **PolyBLEP** band-limited saw and square (`rrender.gd`): Välimäki and others' polynomial band-limited
  step method.
* **State-variable filter** (`rrender.gd`): Andrew Simper's (Cytomic) trapezoidal form of the 2-pole
  filter.
* **Loudness** (`rloudness.gd`): ITU-R BS.1770-4. The analog K-weighting parameters are those that
  reproduce the standard's 48 kHz coefficient table, as used by libebur128 and pyloudnorm.
* **JSON** (`rjson.gd`): the grammar of RFC 8259 (https://www.rfc-editor.org/rfc/rfc8259) as ECMAScript's
  `JSON.parse` reads it. Decimal numbers are converted with correct rounding: the exact fast path of
  William D. Clinger, "How to Read Floating Point Numbers Accurately" (PLDI 1990), and otherwise exact
  big-integer arithmetic, round half to even.
* **UTF-8 decoding** (`rpreset.gd`): invalid bytes are read as U+FFFD the way the WHATWG Encoding Standard
  (https://encoding.spec.whatwg.org/#utf-8-decoder) reads them, as Node.js and browsers do.

The TypeScript core of Ronin Audio, which this addon mirrors, is licensed under the Apache License 2.0
and is not part of this folder.
