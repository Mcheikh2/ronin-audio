## What this changes

<!-- What and why, in a few sentences. Link the issue if there is one. -->

## Sound changes

- [ ] No preset renders differently.
- [ ] Some presets render differently, on purpose: <!-- which ones, and why -->. The pinned digests in
      `tests/unit/determinism.test.ts` are updated.

## Checks I ran

- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run test:ui` (web tool changes)
- [ ] `npm run test:godot` (GDScript changes)
- [ ] `npm run parity`: every render identical (needed for any change to `src/core/` or
      `godot/addons/ronin_audio/`)
- [ ] Generated files are current (`tests/unit/lint.test.ts` names the script to run if not)

## Also

- [ ] `CHANGELOG.md` has a line under "Unreleased".
- [ ] New presets are my own work, not copied from another tool.
- [ ] The web tool still works from the keyboard alone (web tool changes).
