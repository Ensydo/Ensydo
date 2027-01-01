package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The Routines page's category headings: their ⋯ (Rename, Move up and down where the core says
 * they can, Delete), the name typed in the heading, New category, and how the core's
 * `routineCategory` ends are read (crates/ensydo-core/tests/routine.rs has the same JSON).
 */
class RoutineCategoriesComposeTest : NotesComposeTest() {
    /** The sample page with two categories: Health (first) and Home (last). */
    private val model = sampleRoutines.copy(
        groups = sampleRoutines.groups.map { g ->
            if (g.head is GroupHead.Category) g.copy(head = GroupHead.Category("Health", null, "health", up = false, down = true)) else g
        } + RoutineGroup("home", GroupHead.Category("Home", null, "home", up = true, down = false), emptyList()),
    )

    private fun page(sent: MutableList<CategoryAct>, model: RoutinesModel = this.model, ui: Chrome = Chrome()): CategoryMenus {
        val menus = CategoryMenus { sent += it }
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    RoutinesContent(ScreenState.Ready(model), ui, rememberLazyListState(), categories = menus, onNewCategory = { menus.add("Category") }) {}
                }
            }
        }
        return menus
    }

    // @feature:habits.categories
    @Test
    fun the_menu_moves_a_category_only_where_it_can_go_and_deletes_it() {
        val sent = mutableListOf<CategoryAct>()
        page(sent)
        rule.onNodeWithTag("category-menu-health").performClick()
        rule.onNodeWithTag("category-move-up").assertDoesNotExist()
        rule.onNodeWithTag("category-move-down").performClick()
        rule.onNodeWithTag("category-menu").assertDoesNotExist()
        rule.onNodeWithTag("category-menu-home").performClick()
        rule.onNodeWithTag("category-move-down").assertDoesNotExist()
        rule.onNodeWithTag("category-move-up").assertExists()
        rule.onNodeWithTag("category-delete").performClick()
        assertEquals(listOf(CategoryAct.Move("health", up = false), CategoryAct.Deleted("home", true)), sent)
    }

    // @feature:habits.categories
    @Test
    fun rename_types_the_name_in_the_heading_and_done_saves_it() {
        val sent = mutableListOf<CategoryAct>()
        page(sent)
        rule.onNodeWithTag("category-menu-health").performClick()
        rule.onNodeWithTag("category-rename").performClick()
        rule.onNodeWithTag("category-name-field").assertTextEquals("Health")
        rule.onNodeWithTag("category-name-field").performTextReplacement("Body")
        rule.onNodeWithTag("category-name-field").performImeAction()
        rule.onNodeWithTag("category-name-field").assertDoesNotExist()
        assertEquals(listOf<CategoryAct>(CategoryAct.Rename("health", "Body")), sent)
    }

    /** A name left as its field opened isn't sent: one from another device meanwhile stays (zrVb0iBW). */
    // @feature:habits.categories
    @Test
    fun a_name_left_as_it_was_is_not_sent() {
        val sent = mutableListOf<CategoryAct>()
        page(sent)
        rule.onNodeWithTag("category-menu-health").performClick()
        rule.onNodeWithTag("category-rename").performClick()
        rule.onNodeWithTag("category-name-field").performImeAction()
        rule.onNodeWithTag("category-name-field").assertDoesNotExist()
        assertEquals(emptyList<CategoryAct>(), sent)
    }

    // @feature:habits.categories
    @Test
    fun new_category_in_the_headers_menu_sends_its_name_and_the_new_heading_opens_to_type_it() {
        val sent = mutableListOf<CategoryAct>()
        val menus = page(sent)
        rule.onNodeWithTag("page-add").performClick()
        rule.onNodeWithTag("page-add-category").performClick()
        rule.onNodeWithTag("page-add-category").assertDoesNotExist()
        assertEquals(listOf<CategoryAct>(CategoryAct.Add("Category")), sent)
        // The core answers with the new one's id (here the page's last).
        rule.runOnIdle { menus.added("home") }
        rule.onNodeWithTag("category-name-field").assertTextEquals("Category")
        rule.onNodeWithTag("category-name-field").performTextReplacement("Garden")
        rule.onNodeWithTag("category-name-field").performImeAction()
        assertEquals(CategoryAct.Rename("home", "Garden"), sent.last())
        // Only what this page asked for opens.
        rule.runOnIdle { menus.added("health") }
        rule.onNodeWithTag("category-name-field").assertDoesNotExist()
    }

    // @feature:habits.categories
    @Test
    fun the_bars_plus_held_offers_the_same_and_the_header_opens_a_new_routine() {
        val ui = Chrome()
        val sent = mutableListOf<CategoryAct>()
        val opened = mutableListOf<RoutineEditing>()
        ui.openRoutineEditor = { opened += it }
        page(sent, ui = ui)
        rule.waitForIdle()
        assertEquals(listOf("add:routine", "add:category"), ui.addHere!!.map { it.key })
        rule.runOnIdle { ui.addHere!!.last().onPick() }
        assertEquals(listOf<CategoryAct>(CategoryAct.Add("Category")), sent)
        rule.onNodeWithTag("page-add").performClick()
        rule.onNodeWithTag("page-add-routine").performClick()
        assertEquals(1, opened.size)
    }

    /** Without a routine a category wouldn't be on the page: + makes a routine. */
    // @feature:habits.categories
    @Test
    fun without_a_routine_the_headers_plus_opens_a_new_one_at_once() {
        val ui = Chrome()
        val opened = mutableListOf<RoutineEditing>()
        ui.openRoutineEditor = { opened += it }
        page(mutableListOf(), model.copy(any = false, groups = emptyList()), ui)
        rule.onNodeWithTag("page-add").performClick()
        assertEquals(1, opened.size)
        assertEquals(null, ui.addHere)
    }

    /** The last of many categories is below the screen: its name to type comes into sight. */
    // @feature:habits.categories
    @Test
    fun a_new_category_far_down_is_scrolled_to() {
        val many = model.copy(groups = model.groups + List(30) { RoutineGroup("c$it", GroupHead.Category("C$it", null, "c$it", up = true, down = true), emptyList()) })
        val menus = page(mutableListOf(), many)
        rule.onNodeWithTag("category-menu-c29").assertDoesNotExist()
        rule.runOnIdle { menus.add("Category"); menus.added("c29") }
        rule.onNodeWithTag("category-name-field").assertIsDisplayed()
    }

    /** A sync in the middle of the way there doesn't leave it half way. */
    // @feature:habits.categories
    @Test
    fun a_new_category_comes_into_sight_when_the_page_changes_on_the_way() {
        val many = model.groups + List(30) { RoutineGroup("c$it", GroupHead.Category("C$it", null, "c$it", up = true, down = true), emptyList()) }
        var groups by mutableStateOf(many)
        val menus = CategoryMenus {}
        rule.setContent {
            EnsydoTheme { RoutinesContent(ScreenState.Ready(model.copy(groups = groups)), Chrome(), rememberLazyListState(), categories = menus, onNewCategory = {}) {} }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { menus.add("Category"); menus.added("c29"); Snapshot.sendApplyNotifications() }
        rule.mainClock.advanceTimeBy(80)
        rule.runOnUiThread { groups = many.drop(1); Snapshot.sendApplyNotifications() }
        rule.mainClock.autoAdvance = true
        rule.onNodeWithTag("category-name-field").assertIsDisplayed()
    }

    // @feature:habits.categories
    @Test
    fun a_deleted_category_toasts_with_its_undo() {
        val undone = mutableListOf<CheckinEnd>()
        val end = CheckinEnd.CategoryDeleted(CategoryAct.Deleted("c", false))
        rule.setContent {
            EnsydoTheme {
                val host = remember { SnackbarHostState() }
                ShowRoutineToast(RoutineToast.Checkin(end), host) {}
                Box { RoutineToastHost(host, null, { undone += it }) {} }
            }
        }
        rule.onNodeWithText("Category deleted; its routines stay").assertExists()
        rule.onNodeWithTag("routine-toast-undo").performClick()
        assertEquals(listOf<CheckinEnd>(end), undone)
    }

    // @feature:habits.categories
    @Test
    fun the_events_and_ends_are_the_cores_json() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        screens.categoryAct(CategoryAct.Move("c", up = true))
        val e = sent.single()
        assertEquals(true, e.getLong("now") > 0)
        e.remove("now")
        assertEquals("""{"feature":"routine","event":"category","act":{"act":"move","id":"c","up":true}}""", e.toString())
        assertEquals(
            CheckinEnd.CategoryAdded("c"),
            CheckinEnd.parse("""{"call":"routineCategory","act":{"act":"add","name":"Category"},"id":"c","written":["c"]}"""),
        )
        assertEquals(
            CheckinEnd.CategoryDeleted(CategoryAct.Deleted("c", false)),
            CheckinEnd.parse(
                """{"call":"routineCategory","act":{"act":"deleted","id":"c","deleted":true},"id":"c",""" +
                    """"undo":{"act":"deleted","id":"c","deleted":false},"written":["c"]}""",
            ),
        )
        assertNull(CheckinEnd.parse("""{"call":"routineCategory","act":{"act":"rename","id":"c","name":"N"},"id":"c","written":["c"]}"""))
        assertEquals(CheckinEnd.Failed, CheckinEnd.parse("""{"call":"routineCategory","act":{"act":"add","name":"N"},"id":null,"error":"no"}"""))
    }

    private fun menuPicture(name: String) {
        page(mutableListOf())
        rule.onNodeWithTag("page-add").performClick()
        rule.waitForIdle()
        captureScreenRoboImage("screenshots/$name.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h420dp-xxhdpi")
    fun the_headers_menu_light() = menuPicture("routines-add-menu-light")

    @Test
    @Config(qualifiers = "de-w412dp-h420dp-night-xxhdpi")
    fun the_headers_menu_in_german_dark() = menuPicture("routines-add-menu-de-dark")
}
