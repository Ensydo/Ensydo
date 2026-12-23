package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.ui.EnsydoColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** The colour of a part's group in the group look: an area's list takes its own, not the area's. */
class PartToneTest {
    private val themes = listOf(EnsydoColors(dark = false), EnsydoColors(dark = true))

    // @feature:areas.page
    @Test
    fun anAreasListTakesItsOwnColour() {
        for (c in themes) {
            val blue = c.tone("blue")?.fill
            assertNotNull(blue)
            assertEquals(blue, c.partTone(PartHead.Sublist("chores", "Chores", null, "blue"), "green"))
        }
    }

    // As the web's sublist heading (its ListIcon without a colour): none, not the area's.
    // @feature:areas.page
    @Test
    fun anAreasListWithoutAColourIsThePages() {
        for (c in themes) assertNull(c.partTone(PartHead.Sublist("garden", "Garden", null, null), "green"))
    }

    @Test
    fun theTasksWithoutAHeadingTakeTheListsColour() {
        for (c in themes) assertEquals(c.tone("green")?.fill, c.partTone(null, "green"))
    }
}
