package com.ensydo.nativeapp.ui

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.EditOp
import com.ensydo.nativeapp.notes.NoteLink
import com.ensydo.nativeapp.notes.NoteMarker
import com.ensydo.nativeapp.notes.NoteRow
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.NotesEditorContent
import com.ensydo.nativeapp.notes.NotesModel
import com.ensydo.nativeapp.notes.RowKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** What a finger does in a task's notes and files, with a keyboard and with TalkBack (eTJgNVCf). */
@OptIn(ExperimentalTestApi::class, ExperimentalComposeUiApi::class)
@Config(qualifiers = "w412dp-h892dp-xhdpi")
class KeysAndActionsTest : NotesComposeTest() {
    private val heard = mutableListOf<String>()

    private fun show(content: @Composable () -> Unit) {
        rule.setContent { EnsydoTheme(Appearance(animations = AnimationsChoice.Off), content = content) }
        rule.waitForIdle()
    }

    private fun focus(tag: String) = rule.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.RequestFocus)

    private fun press(tag: String, first: Key, second: Key? = null) {
        rule.onNodeWithTag(tag).performKeyInput { listOfNotNull(first, second).forEach { pressKey(it) } }
        rule.waitForIdle()
    }

    private fun actions(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()

    private fun act(tag: String, label: String) {
        rule.runOnUiThread { actions(tag).first { it.label == label }.action() }
        rule.waitForIdle()
    }

    private val picture = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888).asImageBitmap()

    // @feature:attachments.viewer
    @Test
    fun aPictureZoomsAndPagesWithoutAGesture() {
        show { ImageViewerContent("a.jpg", Loaded.Ok(picture), { heard += "close" }, null) { heard += "page:$it" } }
        assertEquals(listOf("Close", "Previous picture", "Next picture", "Zoom in"), actions("viewer-image").map { it.label })
        act("viewer-image", "Next picture")
        act("viewer-image", "Zoom in")
        assertTrue(actions("viewer-image").any { it.label == "Zoom out" })
        act("viewer-image", "Zoom out")
        focus("viewer-image")
        press("viewer-image", Key.DirectionLeft)
        // Zoomed in, the arrows move over the picture.
        press("viewer-image", Key.Plus, Key.DirectionRight)
        press("viewer-image", Key.Minus, Key.DirectionRight)
        act("viewer-image", "Close")
        assertEquals(listOf("page:1", "page:-1", "page:1", "close"), heard)
    }

    // @feature:attachments.viewer
    @Test
    fun aPdfsPagesSayTheirNumber() {
        show { PdfViewerContent("a.pdf", Loaded.Ok(3), {}, null) { _, _ -> Box(Modifier.height(300.dp)) } }
        rule.onNode(hasContentDescription("Page 1")).assertExists()
        rule.onNode(hasContentDescription("Page 2")).assertExists()
    }

    // @feature:attachments.viewer
    @Test
    fun aKeyboardScrollsALongFile() {
        val list = LazyListState()
        show { LazyColumn(Modifier.fillMaxWidth().height(400.dp).scrollKeys(list).testTag("long"), list) { items(50) { Box(Modifier.height(40.dp)) } } }
        focus("long")
        press("long", Key.PageDown)
        val paged = list.firstVisibleItemIndex
        assertTrue("$paged", paged in 7..9)
        press("long", Key.DirectionDown)
        assertTrue(list.firstVisibleItemIndex > paged)
        press("long", Key.MoveEnd)
        assertTrue(!list.canScrollForward)
        press("long", Key.MoveHome)
        assertEquals(0, list.firstVisibleItemIndex)
    }

    // @feature:attachments.remove
    @Test
    fun aFilesRemoveSaysWhichAndTakesAFinger() {
        show { RemoveDot("Holiday.jpg", Modifier) {} }
        rule.onNode(hasContentDescription("Remove Holiday.jpg")).assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
    }

    private fun row(i: Int, text: String, links: List<NoteLink> = emptyList(), kind: RowKind = RowKind.Paragraph) =
        NoteRow(listOf(i), kind, 0, 0, NoteMarker.None, 0, null, text, emptyList(), links = links)

    // @feature:tasks.description
    @Test
    fun aNotesLinkIsAnActionOfItsLineAndCtrlEnter() {
        val site = NoteLink(4, 8, "https://example.com/", "https://example.com/", null, false)
        val model = NotesModel(listOf(row(0, "see site", listOf(site))), null, "{}", "", 0)
        show { NotesEditorContent(model, { true }, { _, _, _ -> }) }
        await { count("notes-row-0") > 0 }
        act("notes-row-0", "Link: site")
        assertEquals(1, count("link-menu"))
    }

    // @feature:tasks.description
    @Test
    fun ctrlEnterOnALinkOpensItsMenu() {
        val site = NoteLink(4, 8, "https://example.com/", "https://example.com/", null, false)
        val sent = mutableListOf<EditOp>()
        val end = androidx.compose.runtime.mutableIntStateOf(0)
        val model = NotesModel(listOf(row(0, "see site", listOf(site))), null, "{}", "", 0)
        show { NotesEditorContent(model, { true }, { _, op, _ -> sent += op }, focusEnd = end.intValue) }
        await { count("notes-row-0") > 0 }
        end.intValue = 1
        await { runCatching { rule.onNodeWithTag("notes-row-0").assertIsFocused() }.isSuccess }
        rule.onNodeWithTag("notes-row-0").performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.Enter) } }
        rule.waitForIdle()
        assertEquals(1, count("link-menu"))
        assertEquals(emptyList<EditOp>(), sent)
    }

    // @feature:tasks.description
    @Test
    fun tabGoesOnFromAPlainLineAndAHeadingIsOne() {
        val sent = mutableListOf<EditOp>()
        val model = NotesModel(listOf(row(0, "Plan", kind = RowKind.Heading), row(1, "text")), null, "{}", "", 0)
        show { NotesEditorContent(model, { true }, { _, op, _ -> sent += op }) }
        await { count("notes-row-1") > 0 }
        assertTrue(rule.onNodeWithTag("notes-row-0").fetchSemanticsNode().config.contains(SemanticsProperties.Heading))
        focus("notes-row-0")
        press("notes-row-0", Key.Tab)
        rule.onNodeWithTag("notes-row-1").assertIsFocused()
        assertEquals(emptyList<EditOp>(), sent)
    }

    // @feature:tasks.description
    @Test
    fun tabRightAfterAListStillTakesTheLineIntoIt() {
        val sent = mutableListOf<EditOp>()
        val item = NoteRow(listOf(0, 0, 0), RowKind.Paragraph, 0, 1, NoteMarker.Bullet, 0, null, "one", emptyList())
        val model = NotesModel(listOf(item, row(1, "text")), null, "{}", "", 0)
        show { NotesEditorContent(model, { true }, { _, op, _ -> sent += op }) }
        await { count("notes-row-1") > 0 }
        focus("notes-row-1")
        press("notes-row-1", Key.Tab)
        assertTrue(sent.toString(), sent.any { it is EditOp.Tab })
    }

    // @feature:tasks.description
    @Test
    fun tabLeavesAListsFirstItemWhichCannotGoIn() {
        val sent = mutableListOf<EditOp>()
        fun item(i: Int, text: String) = NoteRow(listOf(0, i, 0), RowKind.Paragraph, 0, 1, NoteMarker.Check(false), 0, null, text, emptyList())
        val model = NotesModel(listOf(item(0, "one"), item(1, "two")), null, "{}", "", 0)
        show { NotesEditorContent(model, { true }, { _, op, _ -> sent += op }) }
        await { count("notes-row-1") > 0 }
        focus("notes-row-0")
        press("notes-row-0", Key.Tab)
        assertEquals(emptyList<EditOp>(), sent)
        rule.onNodeWithTag("notes-row-0").assertIsNotFocused()
        // The second goes under the first.
        focus("notes-row-1")
        press("notes-row-1", Key.Tab)
        assertTrue(sent.toString(), sent.single() is EditOp.Tab)
    }

    @Test
    fun aFieldThatWrapsLetsTabGo() {
        var text = "a"
        show {
            Column {
                androidx.compose.foundation.text.BasicTextField("a", { text = it }, Modifier.tabLeaves().testTag("one"))
                androidx.compose.foundation.text.BasicTextField("b", {}, Modifier.tabLeaves().testTag("two"))
            }
        }
        focus("one")
        press("one", Key.Tab)
        rule.onNodeWithTag("two").assertIsFocused()
        rule.onNodeWithTag("two").performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }
        rule.waitForIdle()
        rule.onNodeWithTag("one").assertIsFocused()
        assertEquals("a", text)
    }
}
