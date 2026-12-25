# Accessibility

This page says what the web tool and the Godot demo do for people who use a keyboard, need high
contrast or prefer less motion. It also says what has not been checked. The web tool aims at WCAG 2.2
level AA. It has not been audited against it.

## Keyboard (web tool)

Everything in the web tool can be done without a mouse. Tab and Shift+Tab move between controls, and the
focused control has a 2 px cream outline.

| Where | Keys | Action |
| --- | --- | --- |
| Anywhere (not while typing in a field) | Space | play or stop the sound |
| | E | export a WAV |
| | R | generate a new sound from the next generator seed |
| | M | mutate the current sound |
| | Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y | undo, redo |
| | Escape | stop playback and close a message |
| Knob or fader (`role="slider"`) | Up or Right, Down or Left | one step |
| | Shift with an arrow | a tenth of a step |
| | Page Up, Page Down | ten steps |
| | Home, End | the minimum, the maximum |
| | Enter | type a value (Enter keeps it, Escape cancels) |
| | Delete or Backspace | back to the default |
| Switch rows such as the wave or the filter type (`role="radiogroup"`) | arrows, Home, End | choose |
| Category tabs and parameter pages (`role="tablist"`) | arrows | move between tabs |
| Preset list (`role="listbox"`) | Up, Down | load the previous or next preset |
| | Enter | play it |
| Seed and name fields | Enter | apply |

Pointer users can drag a knob up or down (Shift for fine steps) and double-click it to reset it. A preset
file can be dropped anywhere on the window; the **Open** button does the same from the keyboard.

## Names, roles and states (web tool)

* Knobs and faders are ARIA sliders with a label, `aria-valuemin`, `aria-valuemax`, `aria-valuenow`
  and an `aria-valuetext` with the unit ("1.25 kHz", "150 ms", "-12 dB").
* Choice rows are radio groups, on and off switches are `role="switch"` with `aria-checked`, and the
  category bar and the parameter pages are tab lists.
* The play button has `aria-pressed`. Buttons with a shortcut have `aria-keyshortcuts`; the key hint
  drawn on them (SPACE, E, M, R) is hidden from assistive technology, so they are named "Play",
  "Export WAV", "Mutate" and "Generate Laser" (0.1.0 read the hint into the name, "PlaySPACE"; fixed
  after the review).
* Invalid input (a seed out of range, arpeggio steps that do not parse) sets `aria-invalid`, and the
  field gets a border in the warning colour.
* After each render, a polite live region reads the preset name, the length and the loudness, for
  example "Coil Snap: 0.26 seconds, -18.0 LUFS". After an export it reads the size of the file.
  Errors appear in a `role="alert"` box.
* The waveform and the spectrum are canvases with `role="img"` and a label. The numbers they show
  (length, samples, peak, loudness, normalisation gain, DC offset, render time) are also in the
  readout panel as text.

## Colour and contrast

Contrast ratios computed with the WCAG 2.x formula from the colours in `app/src/style.css`. "Lowest" is
the worst background the colour is drawn on as text. The backgrounds include the panel greys, the screen
black and the lightest point of a hovered button.

| Colour | Used for | Lowest | Highest |
| --- | --- | --- | --- |
| cream `#e8dec2` | main text, values, focus ring | 9.50 | 14.53 |
| cream 2 `#c7bd9e` | secondary text | 6.79 | 10.39 |
| cream 3 `#a39d84` | labels, units, key hints, placeholders | 4.68 | 7.15 |
| signal yellow `#f0c12c` | the trace (waveform, spectrum) | 7.50 | 11.47 |
| warning `#e38b72` | error text and invalid fields | 4.98 | 7.61 |
| dark text `#141513` on cream | selected tabs and switches | 13.66 | |
| graticule labels (cream at 62 % on the screen) | scale numbers on the canvases | 6.01 | |

All text is at least 4.5:1. The dimmest cream, `#5f5b4b`, is used only for disabled buttons and
for scale lines. WCAG sets no contrast requirement for disabled controls.

The first version of the palette had labels at 3.73:1 on a hovered button, and placeholders at 2.86:1.
Both were raised before the release (cream 3 from `#918b73` to `#a39d84`; placeholders from the dimmest
cream to cream 3). The Godot demo uses the same palette. All of its text is cream 3 or brighter (at
least 5.67:1 on its lightest panel) or dark on the signal yellow (11.07:1); its dimmest cream had been
used for some labels, and now draws only outlines. `tests/unit/contrast.test.ts` reads the colours
from `app/src/style.css` and `godot/demo/demo.gd` and fails if any of this stops being true.

Colour never carries meaning alone. An invalid field also gets `aria-invalid`. The selected preset has
a bar at its left edge as well as a lighter row. The trace is the only yellow element, and the
numbers it shows are also printed as text.

## Motion and sound

* The only decorative animation (the switch slide) is turned off under `prefers-reduced-motion`.
* The playhead line moves while a sound plays. It shows the play position, so reduced motion does not
  stop it.
* Nothing plays until the user asks: there is no autoplay. Sounds are normalised to a loudness
  target (-18 LUFS unless a preset sets another), so a new sound is not suddenly much louder than the
  last one.

## Godot demo

The demo is a showcase, not a product, and it draws its own interface, so screen readers get nothing
from it. It can be used from the keyboard alone:

| Keys | Action |
| --- | --- |
| Left, Right | previous, next category |
| Up, Down | previous, next preset |
| Enter or Space | play the selected preset |
| 1 to 8 | play the pad of a category |
| S | stop all sounds |

`godot/tests/demo_test.gd` sends these keys (all but Up and Space) and two mouse clicks as input
events, and checks what plays.

## Checked, and how

| Check | How | Result |
| --- | --- | --- |
| Keyboard focus is visible | the browser test focuses a knob with the keyboard and reads its computed outline | not `none`: passes |
| A parameter can be changed from the keyboard | the browser test presses Up five times and Page Up on the pitch knob | the sound re-renders with the new value |
| Contrast | `tests/unit/contrast.test.ts`: the WCAG formula on the colours read from the stylesheet and the demo script | all text at 4.5:1 or more; the test failed when the old colours were put back |
| Demo keyboard control | `npm run test:godot` | 17 of 17 checks pass |

## Not checked

* **Screen readers.** No screen reader (NVDA, JAWS, VoiceOver, Narrator) was used with the web tool.
  The roles and labels above are in the markup, but whether they read well has not been tested.
* **Zoom and reflow.** The layout has one breakpoint, at 1180 px. Zoom at 200 % and 400 % and narrow
  windows were not tested.
* **Forced colours** (Windows high-contrast mode) were not tested. The canvases do not adapt to it.
* **Browsers other than Chrome.**
* **An audit** against WCAG 2.2 by a person, or with an automated checker such as axe.
