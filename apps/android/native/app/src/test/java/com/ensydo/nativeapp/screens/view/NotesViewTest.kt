package com.ensydo.nativeapp.screens.view

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The Notes view's page from the core's model: its groups' headings, each note's first lines, a tap opens the note. */
// @feature:notes.view
@RunWith(RobolectricTestRunner::class)
class NotesViewTest {
    private val compose = composeRule()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, androidx.activity.ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val options = JSONObject("""{"group":"changed","sort":"changed","dir":"asc","doneMode":"off","groupings":["changed","list","tag","none"],"sortings":["changed","title","priority"]}""")

    private fun note(id: String, title: String, vararg preview: String) =
        JSONObject().put("id", id).put("title", title).put("done", false).put("listId", "ideas").put("kind", "note").put("preview", org.json.JSONArray(preview.toList()))

    /** The core's whole model (`NotesScreen`): Pinned, This week and Earlier. */
    private val whole = JSONObject()
        .put("screen", "notes")
        .put("options", options)
        .put(
            "groups",
            org.json.JSONArray()
                .put(JSONObject().put("key", JSONObject().put("kind", "week")).put("listName", JSONObject.NULL).put("rows", org.json.JSONArray().put(note("n1", "Garden", "Seeds", "and tools"))))
                .put(JSONObject().put("key", JSONObject().put("kind", "earlier")).put("listName", JSONObject.NULL).put("rows", org.json.JSONArray().put(note("n2", "Alps")))),
        )
        .put("nextChangeAt", 1_700_000_000_000L)

    @Test
    fun parsesTheCoresGroupsAndPreviews() {
        val m = notesModel(whole)
        assertEquals(NOTES, m.kind)
        assertEquals(listOf("week", "earlier"), m.parts.map { it.key })
        assertEquals("Seeds\nand tools", m.parts[0].rows[0].description)
        assertNull(m.parts[1].rows[0].description)
        assertEquals(1_700_000_000_000L, m.nextChangeAt)
        assertEquals(listOf("changed", "list", "tag", "none"), m.options.groupings)
    }

    @Test
    fun showsThisWeekAndEarlierAndOpensANote() {
        val opened = mutableListOf<String>()
        compose.setContent {
            EnsydoTheme {
                ViewPageContent(
                    ScreenState.Ready(notesModel(whole)), notesHead(), "", "route-notes", remember { Chrome() }, rememberLazyListState(),
                    onOpenTask = { opened += it.id },
                    onCheck = { _, _ -> },
                )
            }
        }
        compose.onNodeWithTag("route-notes").assertIsDisplayed()
        compose.onNodeWithText("All your notes in one place").assertIsDisplayed()
        compose.onNode(hasText("This week") and inSight).assertIsDisplayed()
        compose.onNode(hasText("Earlier") and inSight).assertIsDisplayed()
        // The note's first lines under its title, each on a line of its own.
        compose.onNodeWithText("Seeds\nand tools", useUnmergedTree = true).assertIsDisplayed()
        compose.onAllNodes(hasText("Alps") and inSight, useUnmergedTree = true)[0].performClick()
        compose.waitForIdle()
        assertEquals(listOf("n2"), opened)
    }
}
