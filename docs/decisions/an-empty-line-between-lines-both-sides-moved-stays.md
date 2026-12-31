# An empty line between lines both sides moved stays

When two devices moved the same lines of a text to the same place, the merged text has them [there once](lines-both-sides-moved-to-the-same-place-are-there-once.md), as the older edit wrote them. Where the newer edit has more empty lines above or between them, those are kept too.

**Why:** in Markdown an empty line decides how a text looks: without it, a line below a list becomes part of the last item. The merge kept the older edit's lines and dropped the newer's, its empty lines included. No line with words in it was ever lost that way: 60 million random merges lost none, and one in about 230,000 of the kernel's property test lost an empty one (AGvzrtMO).

**What it costs:** an empty line that the older edit took out while it moved the lines is back when the newer one kept it, and where an empty line already stands right above that place there can be more in a row than either had. An empty line too many is easier to see and to take out than a missing one is to notice.
