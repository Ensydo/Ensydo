package com.ensydo.nativeapp.nav

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NavTest {
    @Test
    fun aTopLevelRouteStartsANewStack() {
        val nav = Nav()
        nav.go(Route.Card("t1"))
        nav.go(Route.Today)
        assertEquals(listOf(Route.Today), nav.stack.value)
    }

    @Test
    fun otherRoutesGoOnTopAndBackPopsThem() {
        val nav = Nav(Route.Today)
        nav.go(Route.Card("t1"))
        nav.go(Route.Card("t1"))
        assertEquals(listOf(Route.Today, Route.Card("t1")), nav.stack.value)
        assertTrue(nav.back())
        assertEquals(Route.Today, nav.current)
        assertFalse(nav.back())
    }
}
