package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListItemInfo

/**
 * The section under the header (C3b, 3KkysFsI): [sectionOf] of the last item on screen whose top is
 * at or above [line] (px from the list's top: the staying header's bottom), from its list [index] and
 * [key]; null when none is, or that item is in no section (above the first heading, or a part
 * without one). Read in a `derivedStateOf`, so only the section's key changes while scrolling.
 */
fun sectionAt(visible: List<LazyListItemInfo>, line: Int, sectionOf: (index: Int, key: Any) -> String?): String? {
    var item: LazyListItemInfo? = null
    for (v in visible) if (v.offset <= line) item = v else break
    return item?.let { sectionOf(it.index, it.key) }
}
