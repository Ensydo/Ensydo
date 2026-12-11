# Mermaid blocks show as diagrams, with an Edit button, fitted to the card

A ` ```mermaid ` code block in a task's description, a list's notes or a comment shows as
its diagram. In the editor a small Edit button sits in its corner (always there on
touch, on hover with a mouse); Edit shows the code with the diagram under it, redrawn as you type,
and Done goes back. The caret arriving in the code another way (arrow keys, a new block) opens it
too. A diagram wider than the card is shrunk to the card's width; a tap shows it full size in the
pictures' viewer (pinch, wheel, drag). Read only (comments, the stand-ins before the editor
loads) it's the diagram alone. The Markdown stays the plain code block, so the CLI, MCP and other
apps see the text. **Why:** an Edit button gives a hint the caret alone doesn't (and the caret
alone would open on a scrolling tap), without Diagram · Code tabs on every block; fitting with a
tap for full size beats scrolling sideways.

- **Security:** the text comes from other members of a shared list. Directives and front-matter
  config are dropped before Mermaid sees it, Mermaid runs `strict` with `htmlLabels: false` and
  every key we set in `secure`, and its SVG goes through DOMPurify again (SVG only, no links,
  images, foreignObject or outside references, CSS only scoped to the drawing)
  (`lib/diagram-source.ts`, `lib/diagram-render.ts`, e2e/diagram-security.spec.ts).
- **Offline:** Mermaid loads on the first diagram, never in the start (`dev/start-check.ts`). The
  service worker leaves its chunks (~1.5 MB gz, `dev/later-files.ts` writes the list into the
  built worker) out of its install and caches them once the page is idle, copying what the last
  version had; app builds ship them.
- **No layout shift:** a diagram's last size is remembered on the device (by a 32-bit hash of its
  text, `ensydo:diagram-sizes`), so its place is kept before it draws.
- Colours from the app's tokens, drawn again when the theme changes.
