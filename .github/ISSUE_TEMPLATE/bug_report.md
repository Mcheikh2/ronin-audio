---
name: Bug report
about: Something renders wrong, a tool fails, or the runtimes disagree
labels: bug
---

## What happened

<!-- One or two sentences. -->

## What you expected

## How to reproduce

1.
2.
3.

**The preset** (paste the JSON, or attach the file):

```json
```

**Where:** <!-- web tool / CLI / library / Godot addon -->

**Command or steps:** <!-- for example: ronin-audio render my.json -o my.wav --rate 44100 -->

## Environment

- Ronin Audio version: <!-- ronin-audio --version, or the commit -->
- Node.js version (CLI and library): <!-- node --version -->
- Browser and version (web tool):
- Godot version (addon):
- Operating system and CPU (for example Windows 11 x64, macOS ARM64):
- Sample rate:

## Determinism problems

If two runtimes or two machines give different output, please attach both WAV files or their SHA-256
hashes, and the output of `npm run parity` if you can run it.

## Anything else

<!-- Logs, screenshots, a recording. Do not post anything secret. -->
