package com.ensydo.nativeapp.screens.list

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StickyTest {
    private val headings = listOf(2, 6, 9)

    private fun stuck(visible: List<Placed>, inset: Int, height: Int) =
        stuckHeading(headings, visible.firstOrNull()?.index ?: 0, { i -> visible.firstOrNull { it.index == i }?.offset }, inset, height)
        .takeIf { visible.isNotEmpty() }

    private data class Placed(val index: Int, val offset: Int, val size: Int)

    @Test
    fun nothingSticksBeforeAHeadingReachesTheInset() {
        val visible = listOf(Placed(0, -300, 100), Placed(1, -100, 60), Placed(2, 500, 40))
        assertNull(stuck(visible, 200, 40))
    }

    @Test
    fun aHeadingSticksUnderThePillOnceItsTopIsAtTheInset() {
        val visible = listOf(Placed(2, -20, 40), Placed(3, 20, 60), Placed(4, 80, 60), Placed(6, 600, 40))
        assertEquals(Stuck(2, 200), stuck(visible, 200, 40))
    }

    @Test
    fun aHeadingScrolledOffTheTopStillSticks() {
        val visible = listOf(Placed(4, -10, 60), Placed(5, 50, 60), Placed(6, 260, 40))
        // Heading 6 is 60 px under the inset, further than a heading's height: no push yet.
        assertEquals(Stuck(2, 200), stuck(visible, 200, 40))
    }

    @Test
    fun theNextHeadingPushesItUp() {
        val visible = listOf(Placed(5, 0, 60), Placed(6, 210, 40))
        // The next one's top is 10 px under the inset: the stuck one's bottom may not go past it.
        assertEquals(Stuck(2, 170), stuck(visible, 200, 40))
    }

    @Test
    fun theNextHeadingTakesOverOnceItReachesTheInset() {
        val visible = listOf(Placed(6, 190, 40), Placed(7, 230, 60))
        assertEquals(Stuck(6, 200), stuck(visible, 200, 40))
    }

    @Test
    fun anEmptyListSticksNothing() {
        assertNull(stuck(emptyList<Placed>(), 200, 40))
    }
}
