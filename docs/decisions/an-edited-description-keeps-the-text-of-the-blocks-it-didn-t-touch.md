# An edited description keeps the text of the blocks it didn't touch

BynIksBc. Before, any edit wrote the whole description again in the editor's own style.

- **Only the blocks that changed are written anew; every other block keeps its source text**, with what is between them. The editor remembers the text it was opened from and where each top-level block is in it, finds the blocks that are still the same (from both ends, then the longest run in common) and copies their text (`apps/web/src/lib/markdown-source.ts`; for Android `ensydo_core::markdown::serialize_over`).
  **Why:** the editor's document can't hold everything Markdown can say. Written anew, `1\.` became a list, a linked picture lost its link, a footnote its text, all in lines nobody touched; and harmless changes of style (`*` to `-`, `&` to `&amp;`) made every edit a change of the whole text, which a merge with another device's edit then had to sort out. Teaching the writer each form one by one never ends; keeping the text covers those nobody thought of.
- **By block, not by character.** A changed block (a whole list, a whole table) is still written in the editor's style.
  **Why:** where a block starts and ends is known from reading it; inside one, mapping an edit back to its source needs a position for every character, which neither parser gives.
- **A block next to a new neighbour keeps its text only if it still reads the same.** Where what's kept meets something new without an empty line between, it's read on its own once and compared; two lists that come to stand together, and links whose address was given inside of a block that's gone, are written anew.
  **Why:** some Markdown means something else by what's around it: a list right below a paragraph is one only as long as what follows it is there, and a kept `[a][1]` is no link without its address.
- **When the blocks can't be found in the text, all of it is written anew,** as before.
  **Why:** a copy from the wrong place would lose text; the editor's own Markdown is right, only restyled.
- **Android is held to the web by a fixture** (`crates/ensydo-core/fixtures/markdown/source.json`, random texts and edits), as for reading and writing. It differs in one place: Rust's parser knows where each list is when bullets and checkboxes are mixed, so it keeps them one by one where the web keeps them together.
