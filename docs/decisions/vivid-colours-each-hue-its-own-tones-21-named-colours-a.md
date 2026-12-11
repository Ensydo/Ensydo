# Vivid colours: each hue its own tones, 21 named colours, a lens on the hue slider

- **Every hue gets its own tones per theme** (`lib/tints.ts`, written to `routes/tints.css` by
  `pnpm tints`): the fill near the lightness where the hue is most colourful, at all the chroma
  the screen shows (Display P3 where the screen has it), a separate ink for chip text (4.5:1), and
  white or dark checks on the fill by contrast. Accents come from the same system.
  **Why:** a single lightness per theme turned amber brown and green muddy, and left blues and
  purples dull.
- **Yellows go as light as they need to look yellow:** on white, text in them takes the ink tone
  while icons, dots and checks stay bright, and their fills get a faint rim. Light fills below 3:1
  on white (orange, green, yellow) are accepted for colour, since text never relies on them.
- **Palette: 21 named colours** (vivid around the wheel, four soft ones, gray). Names are stored,
  so older names keep their hues, and tags without a picked colour keep hashing over the original
  nine.
- **The custom colour shows as a lens** above the hue slider's thumb.
