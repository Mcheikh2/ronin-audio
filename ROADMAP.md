# Roadmap

This is a plan, not a promise. There are no dates. Each item says why it matters. The order is the
order in which the maintainers would take them on.

## Next (0.3)

1. **Run the CI workflow and check parity off Windows.** `.github/workflows/ci.yml` is written but has
   never run. Bit-identical output was measured only on Windows x86-64. A run on Linux x86-64 and on
   macOS ARM64 would show whether the promise holds there too; the design says it should, because the
   renderer uses no library math.
2. **Loops that cannot dip.** Make the renderer ignore attack and release ramps on looping presets, so a
   hand-made loop cannot dip in level at its seam. It changes what two fields mean and needs the same
   change in GDScript, so it is a format decision, not a quick fix.
3. **A Godot import plugin.** It would turn `.json` presets into `AudioStreamWAV` resources at import
   time, so a game pays no render cost at run time and can still keep the small preset in version
   control.
4. **Test exported Godot builds** (desktop and web). The runtime was tested only in the Godot 4.5.1
   editor binary, headless and windowed, because no export templates were installed on the build machine.
5. **A screen-reader pass of the web tool** with NVDA and VoiceOver. The controls have roles, labels and
   value text, but no screen reader was used to check them.
6. **Firefox and Safari checks of the web tool.** Only Chrome 159 was tested.
7. **One verdict for hand-edited presets in both runtimes.** Godot's JSON parser accepts a trailing comma
   and reads a `\u0000` escape as U+FFFD, where the TypeScript validator refuses both (found by the
   review of 0.1.0). Either the GDScript runtime gets its own strict JSON reader, or a test feeds the same
   hostile files to both validators and the differences stay written down.

## Later

* Stereo output, with a pan per voice.
* An importer for sfxr and jsfxr parameter strings, written from their published format descriptions,
  so old sounds can move over. It would map parameters, not copy presets.
* A faster Godot runtime without breaking parity: rendering voices in larger blocks in GDScript, or an
  optional GDExtension port (native builds for each platform, so only if it stays bit-identical).
* More presets, with a folder for presets that users contribute.
* Preset format v2, if a feature needs it. Version 1 files would keep loading and keep rendering the
  same samples.

## Not planned

* Real-time synthesis with live parameter changes while a sound plays. Ronin Audio renders, then
  plays; that is what makes the output reproducible.
* Web Audio in the render path. Its output is not specified to the bit and is known to vary between
  browsers and machines, which would break determinism.
* Sample playback or a music sequencer. Other tools do these well.
