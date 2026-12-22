package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** + held's rows, top to bottom (AddHoldMenu.svelte): Section only where the list can get one. */
class HoldRowsTest {
    // @feature:tasks.add-hold-menu
    @Test
    fun sectionTopsThemWhereTheListCanGetOne() {
        assertEquals(listOf("add:section", "add:ask", "add:routine", "add:note", "add:task"), holdRows(section = true).map { it.first })
        assertEquals(listOf("add:ask", "add:routine", "add:note", "add:task"), holdRows(section = false).map { it.first })
    }
}
