package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.lazy.LazyListItemInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Which section the pill names (C3b, 3KkysFsI): the last item at or above the line. */
class SectionAtTest {
    private class Item(override val index: Int, override val offset: Int) : LazyListItemInfo {
        override val key: Any = index
        override val size = 40
        override val contentType: Any? = null
    }

    private fun items(vararg offsets: Int) = offsets.mapIndexed { i, o -> Item(10 + i, o) }

    // Items 10..13; sections start at 11 ("a") and 13 ("b"), nothing above 11.
    private fun at(visible: List<LazyListItemInfo>, line: Int) =
        sectionAt(visible, line) { index, _ -> listOf(11 to "a", 13 to "b").lastOrNull { it.first <= index }?.second }

    @Test
    fun theItemAtTheLineNamesItsSection() {
        assertEquals("a", at(items(-80, -40, 0, 40), 20))
        assertEquals("b", at(items(-80, -40, 0, 40), 40))
    }

    @Test
    fun anItemAboveTheFirstSectionNamesNone() {
        assertNull(at(items(0, 40, 80, 120), 20))
    }

    @Test
    fun nothingAtOrAboveTheLineNamesNone() {
        assertNull(at(items(50, 90), 20))
        assertNull(at(emptyList(), 20))
    }
}
