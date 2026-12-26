package com.ensydo.nativeapp.links

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.BarCard
import com.ensydo.nativeapp.ui.CardOrigin
import com.ensydo.nativeapp.ui.CardRequest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.SheetKind
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A link opened while something stands over the page (views.url-links): Browse, the menus and
 * search make way, an open card saves and closes first, and only then the link's task opens.
 */
class LinkArrivalTest : NotesComposeTest() {
    private object NoCore : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) = Unit
    }

    private val ui = Chrome()
    private val nav = Nav(Route.Upcoming)
    private val links = LinkOpener(NoCore, nav) {}
    private val opened = mutableListOf<TaskRow>()

    /** The open card is asked to save and close. */
    private var shut = false

    /** False while the activity is built anew. */
    private var screen by mutableStateOf(true)

    private fun show() {
        rule.setContent {
            if (screen) LinkArrival(ui, links, { shut = it }) { opened += it; ui.card = CardRequest(it, CardOrigin.None) }
        }
    }

    private fun open(place: String) {
        rule.runOnIdle { links.open(LinkPlace.parse(JSONObject(place)), fresh = false) }
        rule.waitForIdle()
    }

    private fun cardOf(id: String) = CardRequest(TaskRow(id, id, false), CardOrigin.None)

    // @feature:views.url-links
    @Test
    fun aLinkOpenedOverBrowseClosesItSoItsPageIsSeen() {
        ui.barCard = BarCard.Browse
        ui.holdMenu = true
        ui.searchLifted = true
        ui.sheet = SheetKind.NewList
        show()
        rule.runOnIdle { assertEquals("nothing opened: Browse stays", BarCard.Browse, ui.barCard) }
        open(TODAY)
        assertEquals(Route.Today, nav.current)
        assertNull(ui.barCard)
        assertFalse(ui.holdMenu)
        assertFalse(ui.searchLifted)
        assertEquals("what's typed in a sheet stays", SheetKind.NewList, ui.sheet)
        // Once per link: Browse opened after it stays.
        rule.runOnIdle { ui.barCard = BarCard.Browse }
        rule.waitForIdle()
        assertEquals(BarCard.Browse, ui.barCard)
        open(TODAY)
        assertNull(ui.barCard)
    }

    // @feature:views.url-links
    @Test
    fun anOpenCardSavesAndClosesBeforeTheLinksTaskOpens() {
        ui.card = cardOf("bread")
        show()
        open(MILK)
        assertTrue(shut)
        assertEquals("the card is still closing", emptyList<TaskRow>(), opened)
        // The phone turned meanwhile: the link still waits.
        screen = false
        rule.waitForIdle()
        shut = false
        screen = true
        rule.waitForIdle()
        assertTrue(shut)
        rule.runOnIdle { ui.card = null }
        rule.waitForIdle()
        assertEquals(listOf("Milk"), opened.map { it.title })
        assertFalse(shut)
        assertNull(links.arrival.value)
    }

    // @feature:views.url-links
    @Test
    fun aPagesLinkClosesTheOpenCardAndItsOwnTaskStaysOpen() {
        val milk = cardOf("t1")
        ui.card = milk
        show()
        open(MILK)
        assertFalse("the task it leads to is open already", shut)
        assertSame(milk, ui.card)
        open(TODAY)
        assertTrue(shut)
        rule.runOnIdle { ui.card = null }
        rule.waitForIdle()
        assertEquals(emptyList<TaskRow>(), opened)
    }

    // @feature:views.url-links
    @Test
    fun aLinkToATaskWhoseCardIsClosingOpensItAgainAndTheLatestLinkCounts() {
        val milk = cardOf("t1")
        ui.card = milk
        show()
        open(BREAD)
        rule.runOnIdle { milk.hand.leaving = true }
        open(MILK)
        assertEquals(emptyList<TaskRow>(), opened)
        rule.runOnIdle { ui.card = null }
        rule.waitForIdle()
        assertEquals(listOf("Milk"), opened.map { it.title })
        assertFalse(shut)
    }

    // @feature:views.url-links
    @Test
    fun theLinksTaskOpenedByTheClosingCardStaysAskedForUntilItStands() {
        ui.card = cardOf("bread")
        show()
        open(MILK)
        // Opened while cards were asked to shut, so it shuts itself.
        rule.runOnIdle { ui.card = cardOf("t1") }
        rule.waitForIdle()
        assertTrue(shut)
        rule.runOnIdle { ui.card = null }
        rule.waitForIdle()
        assertEquals(listOf("Milk"), opened.map { it.title })
        assertFalse(shut)
    }

    // @feature:comments.links
    @Test
    fun aCommentsLinkStillShowsItsCommentAfterTheCardBeforeClosed() {
        ui.card = cardOf("t1").also { it.hand.leaving = true }
        show()
        open(MILK_COMMENT)
        // The closing card lets go of the comment asked for (CardComments).
        rule.runOnIdle { links.aimed(); ui.card = null }
        rule.waitForIdle()
        assertEquals(CommentAim("t1", "C0mment1"), links.aim.value)
    }

    // @feature:views.url-links
    @Test
    fun aLinksTaskOpensAtOnceWithNoCardOpen() {
        show()
        open(MILK)
        assertEquals(listOf("Milk"), opened.map { it.title })
    }

    // @feature:habits.reminders
    @Test
    fun aRoutinesReminderOpensThatRoutineOnceTheCardClosed() {
        ui.card = cardOf("t9")
        show()
        open("""{"view":"habits","id":"h1"}""")
        assertEquals(Route.Routines, nav.current)
        assertTrue("the open card saves and closes first", shut)
        assertNull(ui.openRoutine)
        rule.runOnIdle { ui.card = null }
        rule.waitForIdle()
        assertEquals("h1", ui.openRoutine)
        // The page alone (the Routines tile's link) opens none.
        rule.runOnIdle { ui.openRoutine = null }
        open("""{"view":"habits"}""")
        assertNull(ui.openRoutine)
    }

    private companion object {
        const val TODAY = """{"view":"today"}"""
        const val BREAD = """{"view":"list","id":"l1","task":"t2","row":{"id":"t2","title":"Bread","done":false,"listId":"l1"}}"""
        const val MILK_COMMENT = """{"view":"list","id":"l1","task":"t1","comment":"C0mment1","row":{"id":"t1","title":"Milk","done":false,"listId":"l1"}}"""
        const val MILK = """{"view":"list","id":"l1","task":"t1","row":{"id":"t1","title":"Milk","done":false,"listId":"l1"}}"""
    }
}
