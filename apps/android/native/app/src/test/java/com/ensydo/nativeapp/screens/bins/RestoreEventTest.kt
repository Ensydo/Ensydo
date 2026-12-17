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
}
