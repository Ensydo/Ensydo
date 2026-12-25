package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import org.junit.Assert.assertEquals
import org.junit.Test

/** What a page's header takes of a finger's scroll before and after what's below it ([HeadScroll]). */
class HeadScrollTest {
    private val finger = NestedScrollSource.UserInput

    private fun scroll(at: Float = 0f) = HeadScroll(at).apply { travel = 100 }

    @Test
    fun it_goes_first_and_leaves_the_rest_to_the_page() {
        val s = scroll()
        assertEquals(-60f, s.connection.onPreScroll(Offset(5f, -60f), finger).y, 0.01f)
        assertEquals(0.6f, s.at, 0.001f)
        // Sideways is the pager's.
        assertEquals(0f, s.connection.onPreScroll(Offset(5f, 0f), finger).x, 0f)
        assertEquals(-40f, s.connection.onPreScroll(Offset(0f, -60f), finger).y, 0.01f)
        assertEquals(1f, s.at, 0f)
        assertEquals(0f, s.connection.onPreScroll(Offset(0f, -60f), finger).y, 0.01f)
    }

    @Test
    fun it_comes_back_only_with_what_the_page_leaves() {
        val s = scroll(1f)
        assertEquals(0f, s.connection.onPreScroll(Offset(0f, 30f), finger).y, 0f)
        assertEquals(1f, s.at, 0f)
        assertEquals(30f, s.connection.onPostScroll(Offset(0f, 10f), Offset(0f, 30f), finger).y, 0.01f)
        assertEquals(0.7f, s.at, 0.001f)
        assertEquals(70f, s.connection.onPostScroll(Offset.Zero, Offset(0f, 100f), finger).y, 0.01f)
        assertEquals(0f, s.at, 0f)
    }

    @Test
    fun a_header_with_no_way_to_go_takes_nothing() {
        val s = HeadScroll()
        assertEquals(0f, s.connection.onPreScroll(Offset(0f, -60f), finger).y, 0f)
        assertEquals(0f, s.at, 0f)
    }
}
