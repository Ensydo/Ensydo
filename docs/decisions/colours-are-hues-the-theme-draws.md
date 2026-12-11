# Colours are hues the theme draws

Lists, tags, habits and calendars can have any colour: the picker has the named swatches and a rainbow swatch that opens a hue slider with Vivid / Soft. A colour is stored as a palette name (`blue`) or `hue:<0…355>[:soft]`, never as RGB, and every colour, the named ones too, is drawn by the theme (`lib/colors.ts`; the tones per hue and theme are in [Vivid colours: each hue its own tones](vivid-colours-each-hue-its-own-tones-21-named-colours-a.md)).

**Why:** a free RGB picker lets you pick yellow that vanishes on white or navy that vanishes on dark; drawn by the theme, every hue keeps enough contrast in both themes (`colors.test.ts` checks every hue). Stored names stay valid, so no migration; an older app shows a custom colour as none.
