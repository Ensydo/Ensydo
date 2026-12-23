package com.ensydo.nativeapp.screens.bins

import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.nav.Route
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What a bin's restore button sends the core (features/lists.rs `Event`); org.json is Robolectric's. */
@RunWith(RobolectricTestRunner::class)
class RestoreEventTest {
    // @feature:lists.archive
    @Test
    fun theArchiveTakesTheListOutOfTheArchive() {
        val e = AppViewModel.restoreEvent(Route.Archive, "l1", 5L)
        assertEquals("""{"feature":"lists","event":"archive","now":5,"id":"l1","archived":false}""", e.toString())
    }

    // @feature:lists.delete
    @Test
    fun theTrashRestoresTheList() {
        val e = AppViewModel.restoreEvent(Route.Trash, "l1", 5L)
        assertEquals("""{"feature":"lists","event":"restore","now":5,"id":"l1"}""", e.toString())
    }

    // @feature:history.trash
    @Test
    fun theTrashDeletesForGoodOrLeaves() {
        assertEquals(
            """{"feature":"history","event":"purgeItems","now":5,"ids":["t1"]}""",
            AppViewModel.purgeEvent("taskPurged", "t1", 5L).toString(),
        )
        assertEquals("""{"feature":"history","event":"purgeList","now":5,"id":"l1"}""", AppViewModel.purgeEvent("listPurged", "l1", 5L).toString())
        assertEquals("""{"feature":"sharing","event":"leave","now":5,"list":"l1"}""", AppViewModel.purgeEvent("listLeft", "l1", 5L).toString())
    }
}
