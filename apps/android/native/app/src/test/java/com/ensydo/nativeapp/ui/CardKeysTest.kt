package com.ensydo.nativeapp.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.ui.dates.QuickDay
import com.ensydo.nativeapp.ui.dates.WhenPage
import kotlinx.coroutines.flow.MutableSharedFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import android.view.KeyEvent as AndroidKey

/** The open card's menu keys (ui/CardKeys.kt) and a title's keys (ui/AddAgain.kt). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CardKeysTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    // Robolectric needs the activity the compose rule starts known to the package manager.
    private val activity = object : ExternalResource() {
        override fun before() {
            val app = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.app.Application>()
            org.robolectric.Shadows.shadowOf(app.packageManager)
                .addActivityIfNotPresent(android.content.ComponentName(app, ComponentActivity::class.java))
        }
    }

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(activity).around(compose)

    private val picked = mutableListOf<String>()
    private fun entry(id: String, enabled: Boolean = true, sub: List<CardMenuEntry> = emptyList()) =
        CardMenuEntry(id, id, emptyList(), sub = sub, enabled = enabled) { picked += id }

    private val menu = listOf(
        entry("pin"), entry("tags"), entry("assign"), entry("checklist", enabled = false), entry("comment"),
        entry("attach", sub = listOf(entry("attach-photo"), entry("attach-files"))), entry("copy-link"), entry("to-task"),
        entry("follow"), entry("delete"),
        entry("subtask"), entry("drawing", enabled = false), entry("activity"),
    )

    // @feature:keys.task-menu-keys
    @Test
    fun theWebsIdsAreThisCardsEntries() {
        assertEquals("tags", cardEntryFor("tag", menu)?.id)
        assertEquals("assign", cardEntryFor("assignee", menu)?.id)
        assertEquals("attach-files", cardEntryFor("attach", menu)?.id)
        assertEquals("copy-link", cardEntryFor("link", menu)?.id)
        assertEquals("to-task", cardEntryFor("convert", menu)?.id)
        assertEquals("delete", cardEntryFor("delete", menu)?.id)
        assertEquals("subtask", cardEntryFor("subtask", menu)?.id)
        assertEquals("activity", cardEntryFor("activity", menu)?.id)
        assertEquals("drawing", cardEntryFor("draw", listOf(entry("drawing")))?.id)
        // Greyed out, or not on this card: nothing.
        assertNull(cardEntryFor("checklist", menu))
        assertNull(cardEntryFor("draw", menu))
    }

    // @feature:keys.task-menu-keys
    @Test
    fun aKeyPicksItsEntryOnceWhenAndEveningTheirPages() {
        val keys = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val pages = mutableListOf<WhenPage>()
        val days = mutableListOf<String>()
        val quick = listOf(QuickDay("today", "2026-12-23", false, null), QuickDay("evening", "2026-12-23", false, null))
        compose.setContent {
            CompositionLocalProvider(LocalCardKey provides keys) {
                val keyed = rememberCardKey(true)
                CardKeyPick(keyed, if (keyed.value == null) emptyList() else menu, { pages += it }, quick, { days += it.kind }) { it.onClick() }
            }
        }
        for (k in listOf("pin", "follow", "subtask", "activity", "when", "deadline", "evening", "draw")) {
            compose.runOnIdle { assertTrue(keys.tryEmit(k)) }
            compose.waitForIdle()
        }
        assertEquals(listOf("pin", "follow", "subtask", "activity"), picked)
        assertEquals(listOf(WhenPage.Main, WhenPage.Deadline), pages)
        assertEquals(listOf("evening"), days)
    }

    // @feature:keys.global
    @Test
    fun escThrowsANewTasksCardAway() {
        val keys = MutableSharedFlow<String>(extraBufferCapacity = 1)
        var dropped = 0
        compose.setContent {
            CompositionLocalProvider(LocalCardKey provides keys) {
                val keyed = rememberCardKey(true)
                CardKeyPick(keyed, emptyList(), null, emptyList(), null, onDrop = { dropped++ }) { it.onClick() }
            }
        }
        compose.runOnIdle { assertTrue(keys.tryEmit(CARD_DROP)) }
        compose.waitForIdle()
        assertEquals(1, dropped)
        assertEquals(emptyList<String>(), picked)
    }

    private fun key(code: Int, meta: Int = 0, up: Boolean = false) =
        KeyEvent(AndroidKey(0, 0, if (up) AndroidKey.ACTION_UP else AndroidKey.ACTION_DOWN, code, 0, meta))

    // @feature:keys.title-fields
    @Test
    fun aTitlesKeys() {
        val did = mutableListOf<String>()
        fun on(e: KeyEvent, isNew: Boolean = true, tab: Boolean = true, keep: Boolean = true) = enterKey(
            e, isNew, { did += "save" }, { did += "again" },
            if (tab) { { did += "tab" } } else null,
            if (keep) { { did += "keep" } } else null,
        )
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER)))
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER, AndroidKey.META_SHIFT_ON)))
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER, AndroidKey.META_SHIFT_ON), isNew = false))
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER, AndroidKey.META_CTRL_ON)))
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER, AndroidKey.META_ALT_ON)))
        // No marks: Alt+Enter saves as Enter does.
        assertTrue(on(key(AndroidKey.KEYCODE_ENTER, AndroidKey.META_ALT_ON), keep = false))
        assertTrue(on(key(AndroidKey.KEYCODE_TAB)))
        // Its key up is taken too (no tab or line break typed), but does nothing.
        assertTrue(on(key(AndroidKey.KEYCODE_TAB, up = true)))
        // No description, or Shift+Tab: the key goes on.
        assertFalse(on(key(AndroidKey.KEYCODE_TAB), tab = false))
        assertFalse(on(key(AndroidKey.KEYCODE_TAB, AndroidKey.META_SHIFT_ON)))
        assertFalse(on(key(AndroidKey.KEYCODE_A)))
        assertEquals(listOf("save", "again", "save", "save", "keep", "save", "tab"), did)
    }

    // @feature:keys.title-fields
    @Test
    fun altEnterKeepsTheMarkAtTheCursor() {
        // "Call Anna tomorrow at 5": two marks.
        val marks = listOf(QuickMark(10, 18, false), QuickMark(19, 23, false))
        assertEquals(marks[0], markAtCursor(marks, 12))
        assertEquals(marks[0], markAtCursor(marks, 18))
        assertEquals(marks[1], markAtCursor(marks, 23))
        // Between or after them: the last one before the cursor; before them all, the first.
        assertEquals(marks[1], markAtCursor(marks, 30))
        assertEquals(marks[0], markAtCursor(marks, 2))
        assertNull(markAtCursor(emptyList(), 3))
    }

    // @feature:keys.title-fields
    @Test
    fun ctrlEnterInTheDescriptionFinishes() {
        var finished = 0
        compose.setContent {
            EnsydoTheme {
                var text by remember { mutableStateOf("") }
                BasicTextField(text, { text = it }, Modifier.finishKey { finished++ }.testTag("notes"))
            }
        }
        compose.onNodeWithTag("notes").performClick()
        compose.waitForIdle()
        fun press(code: Int, meta: Int = 0) = compose.runOnUiThread {
            val w = compose.activity.window
            w.superDispatchKeyEvent(AndroidKey(0, 0, AndroidKey.ACTION_DOWN, code, 0, meta))
            w.superDispatchKeyEvent(AndroidKey(0, 0, AndroidKey.ACTION_UP, code, 0, meta))
        }
        press(AndroidKey.KEYCODE_A)
        press(AndroidKey.KEYCODE_ENTER, AndroidKey.META_CTRL_ON)
        compose.waitForIdle()
        assertEquals(1, finished)
        compose.onNodeWithText("a").assertExists()
    }
}
