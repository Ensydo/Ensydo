# Lines beside each other merge as two changes

When two devices changed a note or a description, a line that only one of them changed ends up as that one left it, also when the other changed the line right above or below it (AfgZ1ESQ). Only lines that both changed are kept in both versions, the older edit's first; when one version has all the lines of the other, that one is enough.

**Why:** git's rule, which the merge followed, takes neighbouring changes for one conflict and kept the whole block twice. One device that finished a line while another wrote the next one left the unfinished line there too, and a line someone had taken out came back. In the simulation of several devices typing in one description (`convergence/typing.rs`, 20 steps), 36 of 40 runs ended with such a line, and 1 of 40 with this rule. Saving a text over one that came in meanwhile already worked this way (`apply_change`, `diff3.rs`).

**What it costs:** a line that one side took out is gone even if the other changed the lines around it. Its own changes to that line stay.
