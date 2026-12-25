# Performance

Every number here was measured on 2026-12-25 on one machine: AMD Ryzen 9 7900X (12 cores, 24 logical),
63 GB of RAM, Windows 11 Pro 10.0.26300, Node 24.21.0, Chrome 159.0.8154.113, Godot 4.5.1-stable.
Other agents were building their own projects on the same machine at the time, so times vary by some
tens of percent between runs. The scripts that produced them are in `scripts/` and write the JSON files
cited, so each figure can be measured again.

## Rendering

| What | Result | Method |
| --- | --- | --- |
| TypeScript renderer, all 56 presets at 48 kHz | 53.1 s of audio in 236 ms: **225 times real time**, 10.8 million samples per second | `npm run measure`: per preset one warm-up render, then the median of 7 timed renders, summed; one thread. [measurements.json](measurements.json), per preset in [PRESETS.md](PRESETS.md) |
| TypeScript renderer, first (cold) render of each preset, both rates | 106.2 s of audio in 0.69 s | `npm run parity`, one render per preset and rate, no warm-up. [parity-report.json](parity-report.json) |
| GDScript runtime, all 56 presets, both rates | 106.2 s of audio in 9.2 s: **about 11.5 times real time** | the same parity run: `RoninAudio.render` plus `to_stream`, headless, one thread |
| GDScript runtime in the demo, all 56 presets at 44.1 kHz | 53.1 s of audio in 4.6 to 5.6 s of render time (seven runs: 5.05, 4.83, 5.40, 5.45, 4.62, 5.31, 5.57 s) | the demo's background thread, one render at a time, headless and windowed runs; printed by the demo |
| Web tool worker, first render after page load | 4.9 ms for Coil Snap (0.26 s), 50.9 ms for Ocean Swell (5.0 s) | `npm run perf`: median of 5 fresh page loads; the worker's own `performance.now()` around `render()` |
| Largest preset the validator accepts | Node: 0.21 s at 48 kHz, 0.74 s at 192 kHz; GDScript: 4.2 s at 48 kHz | `scripts/worst-case.ts --godot`, one render each; see SECURITY.md |

Per sample, GDScript is 13 times slower than the TypeScript renderer's first, cold renders (the parity
run: 1.88 against 0.14 microseconds) and 20 times slower than its warmed-up renders (0.09 microseconds,
`npm run measure`). For a game this means: render while loading, or on a thread, and keep the streams.

## Start-up

| What | Result | Method |
| --- | --- | --- |
| `ronin-audio --version`, built (`dist/cli/main.js`) | 79 ms | `npm run perf`: wall time of the whole process, median of 15 runs after one warm-up |
| `node src/cli/main.ts --version`, from source | 113 ms | the same; Node strips the types on load |
| Web tool, navigation to the first finished render | 104 ms (Coil Snap), 164 ms (Ocean Swell) | `npm run perf`: headless Chrome, a fresh browser context for each of 5 loads (empty cache), served by `ronin-audio serve` on 127.0.0.1; the app's `performance.mark` at its first render |
| Godot demo, start to all 56 presets rendered | about 5 s (the render times above; the window is usable at once, presets render in the background) | printed by the demo |

## Throughput of the CLI

| What | Result | Method |
| --- | --- | --- |
| `ronin-audio batch presets -o <dir> --rate 44100 --force --quiet` (56 WAVs and a manifest, 53.1 s of audio) | 558 ms wall time | `npm run perf`: median of 5 runs, whole process |

## Memory

| What | Result | Method |
| --- | --- | --- |
| CLI batch of the 56 presets | 117 MB peak resident memory | `process.resourceUsage().maxRSS`, read by a `--import` hook at process exit |
| Node with the core loaded, no render | 84 MB | the same measure, for scale |
| Largest preset at 192 kHz | 170 MB peak | `scripts/worst-case.ts`, a fresh process per render |
| Measuring process of `npm run measure` (56 presets, 8 renders each) | 146 MB peak | `process.resourceUsage().maxRSS` |
| Web tool, main page JavaScript heap | 3.1 MB (Coil Snap), 3.3 MB (Ocean Swell) | Chrome DevTools Protocol `Performance.getMetrics`, `JSHeapUsedSize`; the worker's heap is not included |
| Godot demo | not measured | |

## Size

| What | Result |
| --- | --- |
| Web tool, `dist-app/` | 21 files, 324 KiB (228 KiB gzipped). JavaScript 108 KiB (27 KiB gzipped: the page 99.6 kB, the worker 10.8 kB), CSS 19 KiB (4 KiB), fonts 196 KiB in 16 subset files, of which a browser fetches only the subsets a page uses (the four Latin weights are 85 KiB) |
| A preset | 0.3 to 1.3 KB of JSON for the bundled ones (319 to 1 306 bytes) |
| A WAV | 2 bytes per sample: a 0.26 s laser at 48 kHz is 25 KB; a 5 s loop is 480 KB |

## How to measure again

```sh
npm run build
npm run measure                 # docs/PRESETS.md, docs/measurements.json
npm run perf                    # docs/performance.json (needs Chrome)
npm run parity                  # docs/parity-report.json (needs Godot 4.5)
node scripts/worst-case.ts --godot
```
