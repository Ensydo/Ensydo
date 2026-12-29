package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.ui.lucide.List
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.Movable
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ShareAsk
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.MoveTarget
import org.junit.Assert.assertEquals
import org.junit.Test

/** Browse's areas: their ⋯ (Edit, Move up and down, Archive, Delete), New area, and a list's Move to area. */
class AreasComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<String>()
    private val menus = AreaMenus(
        AreaActions(
            edit = { sent += "edit ${it.id}" },
            move = { id, to -> sent += "move $id $to" },
            archive = { id, withLists -> sent += "archive $id $withLists" },
            trash = { id, withLists -> sent += "trash $id $withLists" },
        ),
    )

    private val home = BrowseArea(
        "home", "Home", false, listOf(BrowsePlace("garden", "Garden", 0, 0)),
        inside = listOf("Garden"), mine = true, movable = Movable(0, last = false),
    )
    private val job = BrowseArea("job", "Job", false, emptyList(), mine = true, movable = Movable(2, last = true))
    private val theirs = BrowseArea("theirs", "Club", false, emptyList())

    /** An area's ⋯ sheet as the app hosts it, and the question its Archive or Delete asks. */
    private fun showMenu(area: BrowseArea) {
        menus.open = area.id
        rule.setContent {
            EnsydoTheme {
                if (menus.open != null) Column { AreaMenu(area) { menus.pick(area, it) } }
                menus.ask?.let { AreaListsDialog(it, { w -> menus.answer(w) }, { menus.answer(null) }) }
            }
        }
    }

    // @feature:areas.manage
    @Test
    fun anAreasHeadingOpensItsMenu() {
        var opened = 0
        rule.setContent { EnsydoTheme { AreaHeading("Home", "home") { opened++ } } }
        rule.onNodeWithTag("area-menu-home").performClick()
        assertEquals(1, opened)
    }

    // @feature:areas.manage
    @Test
    fun anAreasHeadingDrawsItsMarkAndALegacyGroupsItsListIcon() {
        // 3KkysFsI: areas showed no icon. An area's on a square (AreaMark), a list heading a group as a list's.
        var legacy by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme { AreaHeading("Home", "home", icon = ListGlyph.Lucide(LucidePaths.List), color = "blue", legacy = legacy, onMenu = null) }
        }
        // (Inside the heading's button: the unmerged tree.)
        fun marks() = rule.onAllNodes(hasTestTag("area-icon"), useUnmergedTree = true).fetchSemanticsNodes().size
        assertEquals(1, marks())
        legacy = true
        rule.waitForIdle()
        assertEquals(0, marks())
    }

    // @feature:areas.manage
    @Test
    fun theFirstAreaMovesDownOnlyAndEditHandsItOn() {
        showMenu(home)
        assertEquals(0, count("area-move-up"))
        rule.onNodeWithTag("area-move-down").performClick()
        assertEquals(listOf("move home 1"), sent)
        assertEquals(null, menus.open)
        showMenuAgain(home)
        rule.onNodeWithTag("area-edit").performClick()
        assertEquals(listOf("move home 1", "edit home"), sent)
    }

    private fun showMenuAgain(area: BrowseArea) {
        menus.open = area.id
        rule.waitForIdle()
    }

    // @feature:areas.manage
    @Test
    fun theLastAreaMovesUpOnlyToThePlaceTheCoreGaveIt() {
        showMenu(job)
        assertEquals(0, count("area-move-down"))
        rule.onNodeWithTag("area-move-up").performClick()
        assertEquals(listOf("move job 1"), sent)
    }

    // @feature:areas.manage
    @Test
    fun aMembersAreaOffersOnlyEdit() {
        showMenu(theirs)
        rule.onNodeWithTag("area-edit").assertExists()
        assertEquals(0, count("area-move-up") + count("area-move-down") + count("area-archive") + count("area-delete"))
    }

    // @feature:areas.manage
    @Test
    fun newAreaHasAnAreasWordsAndNoBoard() {
        val saved = mutableListOf<String?>()
        rule.setContent { EnsydoTheme { ListEditBody(null, colors = FakeColorPicker, area = true) { n, _, _, _, _, _, _ -> saved += n } } }
        rule.onNodeWithTag("area-new").assertExists()
        rule.onNodeWithText("New area").assertExists()
        assertEquals(0, count("list-kind-board"))
        rule.onNodeWithTag("list-name").performTextInput("Garden")
        rule.onNodeWithText("Create area").performClick()
        assertEquals(listOf("Garden"), saved)
    }

    // @feature:areas.archive-delete
    @Test
    fun anAreaWithListsAsksAndKeepThemArchivesItAlone() {
        showMenu(home)
        rule.onNodeWithTag("area-archive").performClick()
        rule.onNodeWithText("Archive “Home”?").assertExists()
        rule.onNodeWithText("Lists inside: Garden. Archive them too, or keep them? Kept lists move to your first area.").assertExists()
        rule.onNodeWithTag("area-lists-keep").performClick()
        assertEquals(listOf("archive home false"), sent)
        assertEquals(0, count("area-lists-dialog"))
    }

    // @feature:areas.archive-delete
    @Test
    fun deleteThemTooTrashesTheListsAlong() {
        showMenu(home)
        rule.onNodeWithTag("area-delete").performClick()
        rule.onNodeWithText("Delete \"Home\"?").assertExists()
        rule.onNodeWithTag("area-lists-all").performClick()
        assertEquals(listOf("trash home true"), sent)
    }

    // @feature:areas.archive-delete
    @Test
    fun cancelSendsNothingAndAnEmptyAreaIsNotAsked() {
        showMenu(home)
        rule.onNodeWithTag("area-delete").performClick()
        rule.onNodeWithTag("area-lists-cancel").performClick()
        rule.waitForIdle() // The sheet has ridden down.
        assertEquals(emptyList<String>(), sent)
        menus.pick(job, AreaPick.Archive)
        menus.pick(job, AreaPick.Delete)
        assertEquals(listOf("archive job false", "trash job false"), sent)
        assertEquals(null, menus.ask)
    }

    // @feature:areas.move-list
    @Test
    fun moveToAreaOffersTheCoresTargetsHereCheckedAndSendsThePick() {
        val targets = listOf(MoveTarget("home", "Home", here = true), MoveTarget("job", ""))
        val picked = mutableListOf<String>()
        var closed = 0
        rule.setContent {
            EnsydoTheme {
                Text("anchor")
                MoveToAreaMenu(true, targets, { closed++ }) { picked += it.id }
            }
        }
        rule.onNodeWithText("Untitled").assertExists()
        rule.onNodeWithTag("area-move-to-home").performClick()
        assertEquals(1, closed)
        rule.onNodeWithTag("area-move-to-job").performClick()
        assertEquals(listOf("job"), picked)
    }

    // A move into a shared area asks first: Cancel leaves it, Share moves it.
    // @feature:areas.share-confirm
    @Test
    fun aMoveIntoASharedAreaAsksBeforeSharing() {
        val answers = mutableListOf<Pair<Boolean, Boolean>>()
        var move by mutableStateOf<AreaMove?>(AreaMove("g", "f", ask = ShareAsk.Share, listName = "Groceries", areaName = "Family"))
        rule.setContent {
            EnsydoTheme {
                move?.let { m -> AreaMoveDialog(m) { go, stop -> answers += go to stop; move = null } }
            }
        }
        rule.onNodeWithText("Share “Groceries”?").assertExists()
        rule.onNodeWithText("Everyone in Family will see “Groceries” and its tasks.").assertExists()
        rule.onNodeWithTag("area-move-cancel").performClick()
        rule.waitForIdle()
        move = AreaMove("g", "f", ask = ShareAsk.Share, listName = "Groceries", areaName = "Family")
        rule.onNodeWithTag("area-move-share").performClick()
        assertEquals(listOf(false to false, true to false), answers)
    }

    // Out of the shared area that shares it: keep sharing it, or stop.
    // @feature:areas.share-confirm
    @Test
    fun aMoveOutOfTheSharedAreaAsksWhetherItStaysShared() {
        val answers = mutableListOf<Pair<Boolean, Boolean>>()
        var move by mutableStateOf<AreaMove?>(AreaMove("c", null, ask = ShareAsk.Unshare("Club"), listName = "Chess"))
        rule.setContent {
            EnsydoTheme {
                move?.let { m -> AreaMoveDialog(m) { go, stop -> answers += go to stop; move = null } }
            }
        }
        rule.onNodeWithText("Stop sharing “Chess”?").assertExists()
        rule.onNodeWithTag("area-move-keep").performClick()
        move = AreaMove("c", null, ask = ShareAsk.Unshare("Club"), listName = "Chess")
        rule.onNodeWithTag("area-move-stop").performClick()
        assertEquals(listOf(true to false, true to true), answers)
    }

    // A Stop sharing that failed says so and offers the list's Share sheet; Close only closes it.
    // @feature:areas.share-confirm
    @Test
    fun aStopSharingThatFailedPointsToShare() {
        var shared = 0
        var closed = 0
        var failed by mutableStateOf<UnshareFailed?>(UnshareFailed("c", "Chess"))
        rule.setContent {
            EnsydoTheme {
                failed?.let { f -> UnshareFailedDialog(f, onShare = { shared++; failed = null }, onDismiss = { closed++; failed = null }) }
            }
        }
        rule.onNodeWithText("Couldn’t stop sharing “Chess”").assertExists()
        rule.onNodeWithTag("unshare-failed-share").performClick()
        failed = UnshareFailed("c", "Chess", stillIn = true)
        rule.onNodeWithText("It moved, but some of its people are still in a list inside it.", substring = true).assertExists()
        rule.onNodeWithTag("unshare-failed-ok").performClick()
        rule.waitForIdle()
        assertEquals(1 to 1, shared to closed)
    }
}
