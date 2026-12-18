package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListItemInfo

/** The heading that sticks: which one ([index] of the list's items) and where its top goes (px). */
data class Stuck(val index: Int, val y: Int)

/**
 * The section heading that sticks under the header pill. [headings] are the list item indices of
 * the headings (ascending), [firstIndex] the first item on screen, [offsetOf] an item's top (px
 * from the list's top) or null when it isn't on screen, [inset] where a stuck heading sits (below
 * the pill) and [height] a heading's height. A heading sticks once its top is at or above [inset];
 * the next heading pushes it up as it arrives. Null when none has reached it.
 */
fun stuckHeading(headings: List<Int>, firstIndex: Int, offsetOf: (Int) -> Int?, inset: Int, height: Int): Stuck? {
    var current = -1
    for (h in headings) {
        val offset = offsetOf(h)
        val above = if (offset != null) offset <= inset else h < firstIndex
        if (above) current = h else break
    }
    if (current < 0) return null
    var next: Int? = null
    for (h in headings) if (h > current) { next = offsetOf(h); break }
    val y = if (next != null) minOf(inset, next - height) else inset
    return Stuck(current, y)
}

/**
 * The section under the pill (C3b, 3KkysFsI): [sectionOf] of the last item on screen whose top is
 * at or above [line] (px from the list's top: the grown pill's bottom), from its list [index] and
 * [key]; null when none is, or that item is in no section (above the first heading, or a part
 * without one). Read in a `derivedStateOf`, so only the section's key changes while scrolling.
 */
fun sectionAt(visible: List<LazyListItemInfo>, line: Int, sectionOf: (index: Int, key: Any) -> String?): String? {
    var item: LazyListItemInfo? = null
    for (v in visible) if (v.offset <= line) item = v else break
    return item?.let { sectionOf(it.index, it.key) }
}
