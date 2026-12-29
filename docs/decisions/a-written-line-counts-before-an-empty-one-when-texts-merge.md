# A written line counts before an empty one when texts merge

Where a line of a note or a description and the empty line beside it changed places, the merge takes the empty line as the one that moved (AfgZ1ESQ). The other device's change to the written line then applies to it, as [lines beside each other](lines-beside-each-other-merge-as-two-changes.md) does.

**Why:** the comparison keeps as many equal lines as it can, and an empty line counted as much as a written one. It could keep the empty line and take the written one for taken out and written anew; what the other device had made of that line then stood beside its old version, or a line it had taken out came back. No text was lost. In the simulation of several devices typing in one description (`convergence/typing.rs`, 500 steps, every answer arriving), 3 of 20 runs ended with such a line, and none of 50 since.

**What stays the same:** a merge whose comparison gave up no written line for an empty one is what it was before. Lines that stand in a text several times are still told apart by the empty lines between them.
