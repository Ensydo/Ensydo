# Lines both sides moved to the same place are there once

When two devices changed a note or a description and both moved the same line to the same place, the merged text has it there once, with what each wrote below it. It applies to the lines both wrote first at that place, and only to those that the base and both versions each have exactly once.

**Why:** a line diff sees a moved line as one taken out and one written. When each side then wrote something of its own below it, neither had all the lines of the other, so the merge kept both versions: the moved line twice. Turning a checklist on and off does that to a note without anyone moving a line, because the boxes come back below the text. Done on two devices, one of them offline, it left the note's line there twice (found by the web's random user on three devices, CusDnzbR).

**Why not wherever it moved:** a doubled line is a nuisance, a lost one is lost work. "- call back" taken out under one name and written under another by each side may be two calls, and the text can't tell that from a move. So a line written at two places stays at both, as does one that somebody has twice.

**What stays doubled:** a moved line is still there twice when one side also changed the line right after the new place. The merge then sees two changes beside each other, not one place both wrote at. That's a doubled line, never a lost one.

**What it costs:** what the newer edit wrote below the moved lines comes after everything the older one wrote there, also after a new heading. The merge does the same when both write below lines nobody moved.
