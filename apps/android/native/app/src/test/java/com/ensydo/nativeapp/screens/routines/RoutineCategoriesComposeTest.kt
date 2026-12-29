package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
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
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The Routines page's category headings: their ⋯ (Rename, Move up and down where the core says
 * they can, Delete), the name typed in the heading, Add category, and how the core's
 * `routineCategory` ends are read (crates/ensydo-core/tests/routine.rs has the same JSON).
 */
class RoutineCategoriesComposeTest : NotesComposeTest() {
    /** The sample page with two categories: Health (first) and Home (last). */
    private val model = sampleRoutines.copy(
        groups = sampleRoutines.groups.map { g ->
            if (g.head is GroupHead.Category) g.copy(head = GroupHead.Category("Health", null, "health", up = false, down = true)) else g
        } + RoutineGroup("home", GroupHead.Category("Home", null, "home", up = true, down = false), emptyList()),
    )

    private fun page(sent: MutableList<CategoryAct>): CategoryMenus {
        val menus = CategoryMenus { sent += it }
        rule.setContent {
            EnsydoTheme { RoutinesContent(ScreenState.Ready(model), remember { Chrome() }, rememberLazyListState(), categories = menus) {} }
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
    fun add_category_sends_its_name_and_the_new_heading_opens_to_type_it() {
        val sent = mutableListOf<CategoryAct>()
        val menus = page(sent)
        rule.onNodeWithTag("add-habit-category").performClick()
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
}
