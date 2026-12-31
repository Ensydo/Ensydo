package com.ensydo.nativeapp.screens.share

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The view-only link in a list's Share sheet, over a source that stands for the core. */
class ShareLinkComposeTest : NotesComposeTest() {
    private class Fake(@Volatile var model: String) : ScreenSource {
        val sent = java.util.Collections.synchronizedList(mutableListOf<JSONObject>())
        private val watchers = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watchers += onChange
            onChange()
            return AutoCloseable { watchers -= onChange }
        }

        override fun read(key: String) = model

        override fun send(event: () -> JSONObject) {
            sent += event()
        }

        private val done = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 8)
        override val viewLinksDone = done

        fun end(call: String, outcome: String) {
            done.tryEmit("""{"effect":"viewLinks","op":"done","call":{"call":"$call","list":"l1"},"result":{"outcome":"$outcome"}}""")
        }

        fun publish(next: String) {
            model = next
            watchers.forEach { it() }
        }
    }

    private fun model(owner: Boolean = true, on: Boolean = false, offline: Boolean = false, url: String? = null) = JSONObject()
        .put("screen", "shareLink").put("list", "l1").put("fetch", "ready").put("offline", offline).put("owner", owner)
        .put("link", JSONObject().put("on", on).put("url", url ?: JSONObject.NULL).put("expiresAt", JSONObject.NULL).put("opens", if (url == null) JSONObject.NULL else 0))
        .toString()

    private fun show(fake: Fake) {
        rule.setContent { EnsydoTheme { Column { ShareLink(fake, "l1", "Groceries", SharePeople(), look = { ListLook(layout = "board") }) } } }
    }

    private fun tap(tag: String) {
        rule.await { rule.onAllNodes(hasTestTag(tag) and inSight).fetchSemanticsNodes().isNotEmpty() }
        rule.onNode(hasTestTag(tag) and inSight).performClick()
        rule.waitForIdle()
    }

    private fun shows(text: String) {
        rule.await { rule.onAllNodes(hasText(text) and inSight).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun clip() = ApplicationProvider.getApplicationContext<Context>().getSystemService(ClipboardManager::class.java)
        .primaryClip?.getItemAt(0)?.text?.toString()

    // @feature:share.view-link
    @Test
    fun create_asks_first_and_copies_the_new_link() {
        val fake = Fake(model())
        show(fake)
        tap("share-link-start")
        shows("Board")
        tap("share-link-create")
        val create = fake.sent.single()
        assertEquals(listOf("viewLinks", "create", "l1", "board"), listOf("feature", "event", "list", "layout").map(create::getString))
        assertEquals(30, create.getInt("expiresInDays"))
        fake.publish(model(on = true, url = "https://x.test/v/abc#k"))
        shows("Link copied")
        assertEquals("https://x.test/v/abc#k", clip())
        shows("Not opened yet")
    }

    // @feature:share.view-link
    @Test
    fun copy_and_turn_off() {
        val fake = Fake(model(on = true, url = "https://x.test/v/abc#k"))
        show(fake)
        tap("share-link-copy")
        shows("Link copied")
        assertEquals("https://x.test/v/abc#k", clip())
        tap("share-link-off")
        assertEquals(0, fake.sent.size)
        tap("share-link-off-confirm")
        assertEquals("turnOff", fake.sent.single().getString("event"))
    }

    // @feature:share.view-link
    @Test
    fun one_who_is_not_the_owner_only_sees_that_there_is_one() {
        show(Fake(model(owner = false, on = true)))
        shows("Only the owner can copy, change or turn it off.")
        rule.onNode(hasTestTag("share-link-copy")).assertDoesNotExist()
        rule.onNode(hasTestTag("share-link-off")).assertDoesNotExist()
    }

    // @feature:share.view-link
    @Test
    fun offline_it_says_so() {
        show(Fake(model(offline = true)))
        shows("That didn't work. Check your connection and try again.")
        rule.onNode(hasTestTag("share-link-start") and inSight).assertExists()
    }

    // @feature:share.view-link
    @Test
    fun a_refused_change_says_so_and_frees_the_buttons() {
        val fake = Fake(model(on = true, url = "https://x.test/v/abc#k"))
        show(fake)
        tap("share-link-off")
        tap("share-link-off-confirm")
        rule.onNode(hasTestTag("share-link-off") and inSight).assertIsNotEnabled()
        fake.end("turnOff", "failed")
        shows("That didn't work. Check your connection and try again.")
        rule.onNode(hasTestTag("share-link-off") and inSight).assertIsEnabled()
    }

    // @feature:share.view-link
    @Test
    fun picking_the_layout_the_link_has_sends_nothing() {
        val fake = Fake(JSONObject(model(on = true, url = "https://x.test/v/abc#k")).apply { getJSONObject("link").put("layout", "board") }.toString())
        show(fake)
        tap("share-link-layout")
        tap("share-link-layout-board")
        assertEquals(0, fake.sent.size)
        rule.onNode(hasTestTag("share-link-off") and inSight).assertIsEnabled()
    }

    /** What the link's two choices are set to is said with what they are for (eTJgNVCf). */
    // @feature:share.view-link
    @Test
    fun a_choice_says_what_it_is_for_and_its_menu_which_is_on() {
        show(Fake(model()))
        tap("share-link-start")
        // (How this device shows the list is read off the main thread: "List" until then.)
        shows("Board")
        val said = rule.onNode(hasTestTag("share-link-layout") and inSight).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription].first()
        assertEquals("Board", said.substringAfter(": "))
        tap("share-link-layout")
        val on = rule.onNode(androidx.compose.ui.test.isSelected()).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.TestTag]
        assertEquals("share-link-layout-board", on)
    }
}
