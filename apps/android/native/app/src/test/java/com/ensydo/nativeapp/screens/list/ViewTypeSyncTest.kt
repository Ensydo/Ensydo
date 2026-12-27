package com.ensydo.nativeapp.screens.list

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.core.syncNote
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A list's view type follows the user (6zRmgfRH): the look's own choice to carry over once, and a
 * look brought in line with the type the core shows the list with before a View options change.
 */
@RunWith(RobolectricTestRunner::class)
class ViewTypeSyncTest {
    private val due = ViewConfig("due", "due", "asc")

    // @feature:views.layout-sync
    @Test
    fun aLooksViewTypeIsANotebookElseItsLayout() {
        assertNull(ListLook().viewType)
        assertNull(ListLook(view = due, showDone = true).viewType)
        assertEquals("board", ListLook(layout = "board").viewType)
        assertEquals("list", ListLook(layout = "list").viewType)
        assertEquals("notebook", ListLook().withPreset("notebook").viewType)
    }

    // @feature:views.layout-sync
    @Test
    fun aLookFollowsTheShownViewTypeAndKeepsItsOwnViewWhereItCan() {
        val list = ListLook(view = due)
        // Already what's shown: as it is.
        assertSame(list, list.shownAs(board = false, notebook = false))
        val book = ListLook().withPreset("notebook").copy(view = due)
        assertSame(book, book.shownAs(board = false, notebook = true))
        // A board shown: the layout, the view stays.
        assertEquals(ListLook(view = due, layout = "board"), list.shownAs(board = true, notebook = false))
        assertEquals(ListLook(view = due, layout = "list"), ListLook(view = due, layout = "board").shownAs(board = false, notebook = false))
        // A notebook shown: its defaults; one no more: the list's own view back.
        assertEquals(ListLook().withPreset("notebook"), list.shownAs(board = false, notebook = true))
        assertEquals(ListLook(layout = "board"), book.shownAs(board = true, notebook = false))
    }

    // @feature:views.layout-sync
    @Test
    fun theViewTypesChosenOnThisDeviceAreReadForTheMove() {
        val app: Context = ApplicationProvider.getApplicationContext()
        val store = PrefsListStore(app)
        store.saveLook("a", ListLook(layout = "board"))
        store.saveLook("b", ListLook().withPreset("notebook"))
        store.saveLook("c", ListLook(view = due, showDone = true))
        store.saveFolded(setOf("x"))
        assertEquals(mapOf("a" to "board", "b" to "notebook"), store.viewTypes())
    }

    // The carry-over is noted done only when the core's answer says it went through: a failed
    // one, or one refused while held (a local profile moving), is sent again after the next sync.
    // @feature:views.layout-sync
    @Test
    fun aFailedOrRefusedCarryOverIsNotNotedDone() {
        val app: Context = ApplicationProvider.getApplicationContext()
        val store = PrefsListStore(app)
        assertFalse(store.viewTypesMoved())
        val failed = syncNote(JSONObject("""{"op":"done","call":{"call":"lists","movedViewTypes":true,"ids":[]},"error":"Locked"}"""))
        assertEquals(SyncNote.ViewTypesMoved(false), failed)
        store.viewTypesMoveEnded(failed)
        // Refused while held: the driver ends it as the lists call's failure.
        store.viewTypesMoveEnded(SyncNote.Failed("lists", "held"))
        // Another lists call's end isn't the move's.
        store.viewTypesMoveEnded(syncNote(JSONObject("""{"op":"done","call":{"call":"lists","ids":[]},"error":null}""")))
        assertFalse(store.viewTypesMoved())
        val ok = syncNote(JSONObject("""{"op":"done","call":{"call":"lists","movedViewTypes":true,"ids":["r1"]},"error":null}"""))
        assertEquals(SyncNote.ViewTypesMoved(true), ok)
        store.viewTypesMoveEnded(ok)
        // Once per device, like the looks it comes from: another account here carries none over.
        assertTrue(PrefsListStore(app).viewTypesMoved())
    }

    // A move's toast says whether the list is a notebook as the core reads it (the view type
    // picked on any device first): the card that follows the task shows a note by it, not by
    // this device's own looks.
    // @feature:views.layout-sync
    @Test
    fun aMoveIntoANotebookSaysSoInItsToast() {
        val moved = { extra: String -> UndoToast.parse(JSONObject("""{"undo":7,"toast":{"kind":"moved","count":1,"list":"Ideas","inbox":false,"to":"l2","task":"c1"$extra}}"""))!! }
        assertTrue(moved(""","notebook":true""").notebook)
        assertFalse(moved("").notebook)
    }
}
