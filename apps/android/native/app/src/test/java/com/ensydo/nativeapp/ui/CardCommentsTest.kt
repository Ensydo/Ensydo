package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.testing.room
import com.ensydo.nativeapp.testing.assertTapRoom
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.unit.dp
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.CardComment
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.notes.awaitNotes
import com.ensydo.nativeapp.testing.composeRule
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's card shows its comments as the web's does: who and when, a dot on new ones, the user's own to edit or delete, a field to send one. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardCommentsTest {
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

    private val task = TaskRow("t1", "Plan the trip", done = false, listId = "l1")
    private val heard = mutableListOf<String>()

    private val notes = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":TEXT,"spans":[],"links":[]}]}"""
    private val core = object : NotesCore {
        override fun open(markdown: String) = notes.replace("TEXT", org.json.JSONObject.quote(markdown))
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    /** The core's task card with two comments: one by Ann, new to the user, then the user's own, edited. */
    private val json = org.json.JSONObject(
        """{"row":{"id":"t1","title":"Plan the trip","done":false},"body":"","readUpTo":"2026-12-16T10:00:00.000Z",
           "comments":[
             {"id":"c1","author":"u2","body":"Window seats?","createdAt":"2026-12-16T10:00:00.000Z","editedAt":null,"attachments":0,
              "code":"c1","own":false,"name":"Ann","avatar":{"picture":null,"color":"blue","letters":"A"},"unread":true,"ago":{"count":2,"unit":"hour"}},
             {"id":"c2","author":"u1","body":"Booked them.","createdAt":"2026-12-16T11:00:00.000Z","editedAt":"2026-12-16T11:05:00.000Z","attachments":0,
              "code":"c2","own":true,"name":"","avatar":{"picture":null,"color":"green","letters":"ME"},"unread":false,"ago":null}
           ]}""".trimIndent(),
    )

    private fun show(
        draft: String = "",
        facts: com.ensydo.nativeapp.CardFacts = com.ensydo.nativeapp.CardFacts(),
        subtasks: List<TaskRow> = emptyList(),
        aim: com.ensydo.nativeapp.links.CommentAim? = null,
        notesCore: NotesCore = core,
    ) = compose.setContent {
        val comments = CardModel.parse(json).comments
        val actions = CommentActions(
            onDraft = { heard += "draft:$it" },
            onSend = { heard += "send:$it" },
            onEdit = { comment, body, _ -> heard += "edit:${comment.id}:$body" },
            onDelete = { heard += "delete:${it.id}" },
            onRead = { heard += "read:$it" },
            onCopyLink = { heard += "link:$it" },
            onAimed = { heard += "aimed" },
        )
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                TaskCardOverlay(
                    req = CardRequest(task, CardOrigin.None),
                    listName = "Travel",
                    inInbox = false,
                    rowRect = { null },
                    onSave = {},
                    onRename = { _, _ -> },
                    body = "",
                    facts = facts,
                    subtasks = subtasks,
                    subtaskProgress = com.ensydo.nativeapp.Progress(0, subtasks.size),
                    notesCore = notesCore,
                    onDone = {},
                    onCheckOff = {},
                    onUncheck = {},
                    comments = { m -> CardCommentsSection("t1", comments, draft, actions, notesCore, m, aim) },
                )
            }
        }
    }

    // @feature:comments.add
    @Test
    fun theCoresCardGivesItsComments() {
        val card = CardModel.parse(json).comments
        assertEquals("2026-12-16T10:00:00.000Z", card.readUpTo)
        assertEquals(listOf("c1", "c2"), card.comments.map { it.id })
        val (ann, mine) = card.comments
        assertEquals(Triple("Ann", true, false), Triple(ann.author.name, ann.unread, ann.own))
        assertEquals(com.ensydo.nativeapp.screens.search.Ago(2, com.ensydo.nativeapp.screens.search.Ago.Unit.Hour), ann.ago)
        assertTrue(mine.own && mine.edited && mine.ago == null)
        assertEquals(listOf("c1", "c2"), card.comments.map { it.code })
        assertEquals(CardComments(loaded = true), CardModel.parse(org.json.JSONObject("""{"row":{"id":"t1","title":"","done":false},"body":""}""")).comments)
        // The comment kept on the device, unsent.
        assertEquals("Half a thought", CardModel.parse(org.json.JSONObject("""{"row":{"id":"t1","title":"","done":false},"body":"","draft":"Half a thought"}""")).comments.draft)
    }

    // @feature:comments.unread
    @Test
    fun newCommentsHaveADotAndAreMarkedRead() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("comment-new-c1").assertExists()
        compose.onNodeWithTag("comment-new-c2").assertDoesNotExist()
        assertEquals(listOf("read:2026-12-16T10:00:00.000Z"), heard)
    }

    // @feature:comments.unread
    @Test
    fun theCommentsChipGoesToTheNewOneThenToTheField() {
        show(
            facts = com.ensydo.nativeapp.CardFacts(comments = 2, unread = true),
            subtasks = List(20) { TaskRow("s$it", "Subtask $it", done = false, listId = "l1") },
        )
        compose.awaitNotes(2)
        compose.onNodeWithTag("comment-c1").assertIsNotDisplayed()
        compose.onNodeWithTag("comments-jump").assertContentDescriptionEquals("Show comments (2)").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("comment-c1").assertIsDisplayed()
        compose.onNode(field).assertIsNotFocused()
        compose.onNodeWithTag("comments-jump").performClick()
        // The tap makes a new field, which shows (and takes the focus) once the core has opened it.
        compose.await { compose.onAllNodes(field and isFocused()).fetchSemanticsNodes().isNotEmpty() }
    }

    /** The comment field's own line (the notes above have one too). */
    private val field = hasSetTextAction() and hasAnyAncestor(hasTestTag("comment-composer"))

    // @feature:comments.reply-edit-delete
    @Test
    fun onlyTheUsersOwnHasAMenuAndItsDeleteDeletesIt() {
        show()
        // The words come in late and move what is under them: a tap before that can miss.
        compose.awaitNotes(2)
        compose.onNodeWithTag("comment-menu-c1").assertDoesNotExist()
        compose.onNodeWithTag("comment-menu-c2").performClick()
        compose.onNodeWithTag("comment-delete-c2").performClick()
        compose.waitForIdle()
        assertEquals("delete:c2", heard.last())
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun aCommentsWordsShowOnceTheCoreHasReadThem() {
        show()
        compose.await { compose.onAllNodesWithTag("notes-view").fetchSemanticsNodes().size == 2 }
        compose.onNode(hasTestTag("notes-text-0") and hasAnyAncestor(hasTestTag("comment-body-c1"))).assertTextEquals("Window seats?")
    }

    // @feature:comments.draft
    @Test
    fun theDraftIsSentByItsButton() {
        show(draft = "On my way")
        compose.awaitNotes(2)
        compose.onNodeWithTag("comment-send").performClick()
        compose.waitForIdle()
        assertEquals("send:On my way", heard.last())
    }

    // @feature:comments.links
    @Test
    fun eachCommentsLinkButtonCopiesItsLinkAndSaysCopied() {
        show()
        compose.awaitNotes(2)
        val button = compose.onNodeWithTag("comment-link-c1")
        button.assertContentDescriptionEquals("Copy link to this comment").performClick()
        compose.waitForIdle()
        assertEquals("link:c1", heard.last())
        button.assertContentDescriptionEquals("Copied")
        // A moment later it offers to copy again.
        compose.mainClock.advanceTimeBy(2_000)
        button.assertContentDescriptionEquals("Copy link to this comment")
    }

    // @feature:comments.links
    @Test
    fun aLinkToACommentShowsThatComment() {
        show(
            subtasks = List(20) { TaskRow("s$it", "Subtask $it", done = false, listId = "l1") },
            aim = com.ensydo.nativeapp.links.CommentAim("t1", "c2"),
        )
        compose.await { "aimed" in heard }
        awaitInView("comment-c2")
    }

    // @feature:comments.links
    @Test
    fun aLinkToACommentShowsItOnceTheNotesAreIn() {
        val read = java.util.concurrent.CountDownLatch(1)
        val slow = object : NotesCore by core {
            override fun open(markdown: String): String {
                check(read.await(20, java.util.concurrent.TimeUnit.SECONDS))
                return core.open(markdown)
            }
        }
        show(
            subtasks = List(20) { TaskRow("s$it", "Subtask $it", done = false, listId = "l1") },
            aim = com.ensydo.nativeapp.links.CommentAim("t1", "c2"),
            notesCore = slow,
        )
        try {
            compose.await { "aimed" in heard }
            compose.waitForIdle()
            compose.onNodeWithTag("comment-c2").assertIsNotDisplayed()
        } finally {
            read.countDown()
        }
        awaitInView("comment-c2")
    }

    // @feature:comments.links
    @Test
    fun aLinkToACommentScrollsToItOnceTheCardShowsItsComments() {
        aimedBelow(scrolledTo = 0)
        awaitInView("comment-c2")
    }

    // @feature:comments.links
    @Test
    fun aLinkToACommentStaysWhereTheUserScrolledBeforeTheNotesWereIn() {
        val scroll = aimedBelow(scrolledTo = 30)
        repeat(5) {
            compose.mainClock.advanceTimeByFrame()
            compose.waitForIdle()
        }
        assertEquals(30, scroll.value)
        compose.onNodeWithTag("comment-c2").assertIsNotDisplayed()
    }

    /** The comments far below in a scroller that shows them only after it was scrolled to [scrolledTo]. */
    private fun aimedBelow(scrolledTo: Int): androidx.compose.foundation.ScrollState {
        val scroll = androidx.compose.foundation.ScrollState(0)
        var shown by mutableStateOf(false)
        val actions = CommentActions({}, {}, { _, _, _ -> }, {}, {}, onAimed = { heard += "aimed" })
        compose.setContent {
            EnsydoTheme {
                androidx.compose.runtime.CompositionLocalProvider(LocalCommentsJump provides CommentsJump(at = { scroll.value }, shown = { shown })) {
                    androidx.compose.foundation.layout.Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                        androidx.compose.foundation.layout.Spacer(Modifier.height(3000.dp))
                        CardCommentsSection("t1", CardModel.parse(json).comments, "", actions, core, aim = com.ensydo.nativeapp.links.CommentAim("t1", "c2"))
                    }
                }
            }
        }
        compose.await { "aimed" in heard }
        compose.waitForIdle()
        compose.onNodeWithTag("comment-c2").assertIsNotDisplayed()
        compose.runOnIdle { scroll.dispatchRawDelta(scrolledTo.toFloat()) }
        shown = true
        compose.waitForIdle()
        return scroll
    }

    /** The scroll starts once the notes above are drawn, which the core reads on its own thread. */
    private fun awaitInView(tag: String) = compose.await { runCatching { compose.onNodeWithTag(tag).assertIsDisplayed() }.isSuccess }

    // @feature:comments.links
    @Test
    fun aLinkToAnotherTasksCommentIsLeftForItsCard() {
        show(aim = com.ensydo.nativeapp.links.CommentAim("t9", "c2"))
        compose.waitForIdle()
        assertTrue("aimed" !in heard)
    }

    // @feature:comments.draft
    @Test
    fun theFieldOpensWithTheDraftKeptForTheTask() {
        show(draft = "Half a thought")
        compose.awaitNotes(2)
        // (The editor's line starts with its zero-width mark.)
        compose.onNode(field and androidx.compose.ui.test.hasText("Half a thought", substring = true)).assertExists()
    }

    // @feature:comments.links
    @Test
    fun aCardClosedBeforeItShowedTheCommentLetsGoOfIt() {
        var open by mutableStateOf(true)
        val comments = CardModel.parse(json).comments
        val actions = CommentActions({}, {}, { _, _, _ -> }, {}, {}, onAimed = { heard += "aimed" })
        compose.setContent {
            EnsydoTheme {
                if (open) CardCommentsSection("t1", comments, "", actions, core, aim = com.ensydo.nativeapp.links.CommentAim("t1", "gone1"))
            }
        }
        compose.waitForIdle()
        assertTrue("aimed" !in heard)
        open = false
        compose.waitForIdle()
        assertEquals(listOf("aimed"), heard)
    }

    /** A core whose edits wait for [gate]; [answered] counts the ones answered. */
    private class SlowCore(val gate: java.util.concurrent.CountDownLatch, val fake: FakeNotesCore = FakeNotesCore()) : NotesCore by fake {
        val answered = java.util.concurrent.atomic.AtomicInteger()
        override fun edit(doc: String, caret: String, edit: String): String {
            gate.await()
            return fake.edit(doc, caret, edit).also { answered.incrementAndGet() }
        }
    }

    // @feature:comments.draft
    @Test
    fun aChangeTheFieldReportsAfterItWasSentIsntKept() {
        val slow = SlowCore(java.util.concurrent.CountDownLatch(1))
        show(draft = "On my way", notesCore = slow)
        compose.awaitNotes(2)
        compose.onNode(field).performTextInput("!")
        // Sent while the core is still on the last key typed.
        compose.onNodeWithTag("comment-send").performClick()
        compose.waitForIdle()
        assertEquals("send:On my way", heard.last())
        slow.gate.countDown()
        compose.await { slow.answered.get() == 1 }
        Thread.sleep(50)
        compose.waitForIdle()
        assertEquals("send:On my way", heard.last())
    }

    // @feature:comments.draft
    @Test
    fun aFieldTypedInBeforeTheCardIsInStaysUnderTheFingers() {
        var comments by mutableStateOf(CardComments())
        val actions = CommentActions({ heard += "draft:$it" }, {}, { _, _, _ -> }, {}, {})
        val jump = CommentsJump()
        val typing = FakeNotesCore()
        compose.setContent {
            EnsydoTheme {
                androidx.compose.runtime.CompositionLocalProvider(LocalCommentsJump provides jump) { CardCommentsSection("t1", comments, "", actions, typing) }
            }
        }
        // (The menu's Comment, tapped that early.)
        compose.runOnIdle { jump.asked++ }
        compose.await { compose.onAllNodes(field).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(field).performTextInput("!")
        compose.await { "draft:md1" in heard }
        compose.onNode(field and isFocused()).assertExists()
        // The core's card comes in: the field typed in isn't made again.
        comments = CardModel.parse(json).comments
        compose.waitForIdle()
        compose.onNode(field and isFocused()).assertExists()
    }

    /** Whether the card shows its comments' heading and its field. */
    private fun section() = compose.onAllNodesWithTag("comments-heading").fetchSemanticsNodes().size to
        compose.onAllNodesWithTag("comment-composer").fetchSemanticsNodes().size

    // No one to write to and nothing written: nothing of it, until the menu's Comment asks for the field (7LkRk0aN).
    // @feature:comments.add
    @Test
    fun theFieldIsntShownWhereThereIsNoOneToWriteToUntilItsAskedFor() {
        val jump = CommentsJump()
        compose.setContent {
            EnsydoTheme {
                androidx.compose.runtime.CompositionLocalProvider(LocalCommentsJump provides jump) {
                    CardCommentsSection("t1", CardComments(loaded = true), "", CommentActions({}, {}, { _, _, _ -> }, {}, {}), FakeNotesCore())
                }
            }
        }
        compose.waitForIdle()
        assertEquals(0 to 0, section())
        compose.runOnIdle { jump.asked++ }
        compose.await { compose.onAllNodes(field and isFocused()).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(1 to 1, section())
    }

    // With others in its list (the core's word), or with a comment.
    // @feature:comments.add
    @Test
    fun theFieldIsShownWithOthersInTheListOrWithAComment() {
        var comments by mutableStateOf(CardModel.parse(org.json.JSONObject("""{"row":{"id":"t1","title":"","done":false},"body":"","commentsShown":true}""")).comments)
        compose.setContent { EnsydoTheme { CardCommentsSection("t1", comments, "", CommentActions({}, {}, { _, _, _ -> }, {}, {}), FakeNotesCore()) } }
        compose.waitForIdle()
        assertEquals(1 to 1, section())
        comments = CardModel.parse(json).comments.copy(shown = false)
        compose.waitForIdle()
        assertEquals(1 to 1, section())
    }

    // What isn't sent is never hidden: a draft, a file picked, one that couldn't be sent. Emptied, the field stays under the fingers.
    // @feature:comments.draft
    @Test
    fun whatIsntSentIsNeverHidden() {
        val none = com.ensydo.nativeapp.CommentFilesState()
        var draft by mutableStateOf("")
        var files by mutableStateOf(none)
        var task by mutableStateOf("t1")
        compose.setContent {
            EnsydoTheme { CardCommentsSection(task, CardComments(loaded = true), draft, CommentActions({}, {}, { _, _, _ -> }, {}, {}), FakeNotesCore(), files = files) }
        }
        compose.waitForIdle()
        assertEquals(0 to 0, section())
        draft = "Not sent"
        compose.waitForIdle()
        assertEquals(1 to 1, section())
        draft = ""
        compose.waitForIdle()
        assertEquals(1 to 1, section())
        task = "t2"
        compose.waitForIdle()
        assertEquals(0 to 0, section())
        files = none.copy(problem = "offline")
        compose.waitForIdle()
        assertEquals(1 to 1, section())
        task = "t3"
        files = none.copy(files = listOf(com.ensydo.nativeapp.PickedFile("content://a", "a.pdf", 9, "application/pdf")))
        compose.waitForIdle()
        assertEquals(1 to 1, section())
    }

    @Test
    fun screenshotLight() {
        show()
        // The notes and the comment field: the core opens each on its own thread.
        compose.awaitNotes(2)
        captureScreenRoboImage("screenshots/task-card-comments-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        // The notes and the comment field: the core opens each on its own thread.
        compose.awaitNotes(2)
        captureScreenRoboImage("screenshots/task-card-comments-dark.png")
    }

    /** Copy link and ⋯ have a finger's room each, not over the other's or the words beside them (NpTdkIHp). */
    // @feature:comments.links
    // @feature:comments.reply-edit-delete
    @Test
    fun aCommentsIconsHaveAFingersRoom() {
        show()
        compose.awaitNotes(2)
        assertTapRoom(listOf("comment-link-c1", "comment-link-c2", "comment-menu-c2").map { compose.onNodeWithTag(it).fetchSemanticsNode() })
        for (id in listOf("c1", "c2")) {
            val words = compose.onNodeWithTag("comment-body-$id").fetchSemanticsNode().room()
            assertTrue(words.right <= compose.onNodeWithTag("comment-link-$id").fetchSemanticsNode().room().left + 1)
        }
        // At their edges towards each other.
        compose.onNodeWithTag("comment-link-c2").performTouchInput { click(Offset(width - 2f, height / 2f)) }
        compose.waitForIdle()
        assertEquals("link:c2", heard.last())
        compose.onNodeWithTag("comment-menu-c2").performTouchInput { click(Offset(2f, height / 2f)) }
        compose.onNodeWithTag("comment-delete-c2").assertExists()
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun saveIsntUnderTheNextCommentsIcons() {
        val all = json.getJSONArray("comments")
        all.put(org.json.JSONObject(all.getJSONObject(1).toString()).put("id", "c3").put("code", "c3"))
        show()
        compose.awaitNotes(2)
        compose.onNodeWithTag("comment-menu-c2").performClick()
        compose.onNodeWithTag("comment-edit-c2").performClick()
        compose.waitForIdle()
        val save = compose.onNodeWithTag("comment-save-c2").fetchSemanticsNode().room()
        for (icon in listOf("link", "menu")) {
            val next = compose.onNodeWithTag("comment-$icon-c3").fetchSemanticsNode().room()
            assertTrue("$save and $next", save.bottom <= next.top + 1)
        }
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun anEditNotSavedIsOpenAgainWithItsCardUntilItsCancelled() {
        var open by mutableStateOf(true)
        var edits by mutableStateOf(emptyMap<String, CommentEdit>())
        var comments by mutableStateOf(CardModel.parse(json).comments)
        val saved = mutableListOf<Triple<String, String, String>>()
        val actions = CommentActions(
            {}, {}, { id, body, was -> saved += Triple(id.id, body, was) }, {}, {},
            onEditing = { id, edit -> edits = if (edit == null) edits - id else edits + (id to edit) },
        )
        val typing = FakeNotesCore()
        compose.setContent {
            EnsydoTheme { if (open) CardCommentsSection("t1", comments, "", actions, typing, edits = edits) }
        }
        compose.onNodeWithTag("comment-menu-c2").performClick()
        compose.onNodeWithTag("comment-edit-c2").performClick()
        compose.waitForIdle()
        // Begun, nothing typed: nothing to keep.
        assertEquals(emptyMap<String, CommentEdit>(), edits)
        compose.await { compose.onAllNodes(isFocused()).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(isFocused()).performTextInput("!")
        compose.await { edits == mapOf("c2" to CommentEdit("md1", "Booked them.", "t1", "2026-12-16T11:00:00.000Z")) }

        // Another device changes it meanwhile: the edit still says what it was typed over (zrVb0iBW).
        comments = comments.copy(comments = comments.comments.map { if (it.id == "c2") it.copy(body = "Booked both.") else it })

        open = false
        compose.waitForIdle()
        open = true
        // The core opens the note on its own thread: the editor is there once it has.
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("comment-editor-c1").assertDoesNotExist()
        compose.onNodeWithTag("comment-save-c2").performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("c2", "md1", "Booked them.")), saved)
        edits = mapOf("c2" to CommentEdit("md2", "Booked them."))
        open = false
        compose.waitForIdle()
        open = true
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("comment-cancel-c2").performClick()
        compose.waitForIdle()
        assertEquals(emptyMap<String, CommentEdit>(), edits)
        compose.onNodeWithTag("comment-editor-c2").assertDoesNotExist()
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun anEditThatFailsAtOnceOrWhileItsEditorIsOpenAgainIsInIt() {
        val was = "Booked them."
        var edits by mutableStateOf(mapOf("c2" to CommentEdit("Booked all.", was, "t1", again = 1)))
        var saves = 0
        var last = ""
        val actions = CommentActions(
            {}, {},
            // It fails before Save has returned.
            { id, body, over -> last = body; if (++saves == 1) edits = mapOf(id.id to CommentEdit(body, over, "t1", again = 2)) },
            {}, {},
            onEditing = { id, edit -> edits = if (edit == null) edits - id else edits + (id to edit) },
        )
        val typing = FakeNotesCore()
        compose.setContent { EnsydoTheme { CardCommentsSection("t1", CardModel.parse(json).comments, "", actions, typing, edits = edits) } }
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("comment-save-c2").performClick()
        compose.waitForIdle()
        assertEquals(1, saves)
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        // Saved, and edited anew: the failure comes while nothing is typed yet.
        compose.onNodeWithTag("comment-save-c2").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("comment-menu-c2").performClick()
        compose.onNodeWithTag("comment-edit-c2").performClick()
        compose.waitForIdle()
        last = ""
        edits = mapOf("c2" to CommentEdit("Booked all.", was, "t1", again = 3))
        compose.waitForIdle()
        compose.onNodeWithTag("comment-save-c2").performClick()
        compose.waitForIdle()
        assertEquals(3, saves)
        assertEquals("Booked all.", last)
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun anEditThatCouldNotBeSavedIsInItsEditorAgain() {
        var edits by mutableStateOf(emptyMap<String, CommentEdit>())
        val was = "Booked them."
        val saved = mutableListOf<Triple<String, String, String>>()
        val actions = CommentActions(
            {}, {}, { id, body, over -> saved += Triple(id.id, body, over) }, {}, {},
            onEditing = { id, edit -> edits = if (edit == null) edits - id else edits + (id to edit) },
        )
        val typing = FakeNotesCore()
        compose.setContent { EnsydoTheme { CardCommentsSection("t1", CardModel.parse(json).comments, "", actions, typing, edits = edits) } }
        compose.onNodeWithTag("comment-editor-c2").assertDoesNotExist()
        // It failed: the card is still open.
        edits = mapOf("c2" to CommentEdit("Booked all.", was, "t1", again = 1))
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("comment-save-c2").performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("c2", "Booked all.", was)), saved)
        assertEquals(emptyMap<String, CommentEdit>(), edits)
        compose.onNodeWithTag("comment-editor-c2").assertDoesNotExist()
        // And again, though it's the same words.
        edits = mapOf("c2" to CommentEdit("Booked all.", was, "t1", again = 2))
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("comment-cancel-c2").performClick()
        compose.waitForIdle()
        assertEquals(emptyMap<String, CommentEdit>(), edits)
        compose.onNodeWithTag("comment-editor-c2").assertDoesNotExist()
    }

    // Another device moves the task: its card closes, and it's a new task there with new comments (8nq2R9Xq).
    // @feature:comments.reply-edit-delete
    // @feature:tasks.move
    @Test
    fun anEditNotSavedIsOpenAgainOnceItsTaskWasMoved() {
        val before = CardModel.parse(json).comments
        val edit = CommentEdit("Booked all.", "Booked them.", "t1", "2026-12-16T11:00:00.000Z")
        var edits by mutableStateOf(mapOf("c2" to edit))
        val saved = mutableListOf<Triple<String, String, String>>()
        val actions = CommentActions(
            {}, {}, { id, body, was -> saved += Triple(id.id, body, was) }, {}, {},
            onEditing = { id, it -> edits = if (it == null) edits - id else edits + (id to it) },
        )
        val there = before.copy(comments = before.comments.map { it.copy(id = "${it.id}-there") }, former = listOf("t1"))
        val notes = FakeNotesCore()
        compose.setContent {
            EnsydoTheme { CardCommentsSection("t2", there, "", actions, notes, edits = edits) }
        }
        compose.await { compose.onAllNodesWithTag("comment-editor-c2-there").fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        assertEquals(mapOf("c2-there" to edit.copy(task = "t2")), edits)
        compose.onNodeWithTag("comment-save-c2-there").performClick()
        compose.waitForIdle()
        assertEquals(listOf(Triple("c2-there", "Booked all.", "Booked them.")), saved)
        assertEquals(emptyMap<String, CommentEdit>(), edits)
    }

    // The card is the moved task at once, and shows what it showed until that's read: a letter typed meanwhile (8nq2R9Xq).
    // @feature:comments.reply-edit-delete
    // @feature:tasks.move
    @Test
    fun anEditTypedOnWhileItsTaskIsMovedHereGoesWithIt() {
        val before = CardModel.parse(json).comments
        var task by mutableStateOf("t1")
        var comments by mutableStateOf(before)
        var edits by mutableStateOf(mapOf("c2" to CommentEdit("Booked", "Booked them.", "t1", "2026-12-16T11:00:00.000Z")))
        val actions = CommentActions({}, {}, { _, _, _ -> }, {}, {}, onEditing = { id, it -> edits = if (it == null) edits - id else edits + (id to it) })
        // One core, as in the app: a new one with each recomposition opens the note anew, without a field until it has.
        val notes = FakeNotesCore()
        compose.setContent {
            EnsydoTheme { CardCommentsSection(task, comments, "", actions, notes, edits = edits) }
        }
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        task = "t2"
        compose.waitForIdle()
        compose.onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("comment-editor-c2"))).performTextInput("!")
        compose.await { edits["c2"]?.task == "t2" }
        val typed = edits.getValue("c2")
        comments = before.copy(comments = before.comments.map { it.copy(id = "${it.id}-there") }, former = listOf("t1"))
        compose.await { compose.onAllNodesWithTag("comment-editor-c2-there").fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        assertEquals(mapOf("c2-there" to typed), edits)
    }

    // Android ends the app during an edit, and then its task is moved before another letter (8nq2R9Xq).
    // @feature:comments.reply-edit-delete
    // @feature:tasks.move
    @Test
    fun anEditGoesWithItsMovedTaskAfterTheAppWasEnded() {
        val before = CardModel.parse(json).comments
        var task by mutableStateOf("t1")
        var comments by mutableStateOf(before)
        val edit = CommentEdit("Booked all.", "Booked them.", "t1", "2026-12-16T11:00:00.000Z")
        var edits by mutableStateOf(mapOf("c2" to edit))
        val actions = CommentActions({}, {}, { _, _, _ -> }, {}, {}, onEditing = { id, it -> edits = if (it == null) edits - id else edits + (id to it) })
        val notes = FakeNotesCore()
        val restore = StateRestorationTester(compose)
        restore.setContent {
            EnsydoTheme { CardCommentsSection(task, comments, "", actions, notes, edits = edits) }
        }
        compose.await { compose.onAllNodesWithTag("comment-editor-c2").fetchSemanticsNodes().isNotEmpty() }
        // The app's own memory of it is gone with its process; the screen's saved state isn't.
        edits = emptyMap()
        restore.emulateSavedInstanceStateRestore()
        compose.await { edits == mapOf("c2" to edit) }
        task = "t2"
        comments = before.copy(comments = before.comments.map { it.copy(id = "${it.id}-there") }, former = listOf("t1"))
        compose.await { compose.onAllNodesWithTag("comment-editor-c2-there").fetchSemanticsNodes().isNotEmpty() }
        compose.waitForIdle()
        assertEquals(mapOf("c2-there" to edit.copy(task = "t2")), edits)
    }

    // @feature:comments.reply-edit-delete
    @Test
    fun anEditGoesOnlyToTheCommentItWasOf() {
        val at = "2026-12-16T11:00:00.000Z"
        val mine = CardModel.parse(json).comments.comments[1]
        val edits = mapOf("c2" to CommentEdit("New", "Booked them.", "t1", at))
        fun found(vararg comments: CardComment, former: List<String> = listOf("t1")) =
            movedEdits(edits, CardComments(comments.toList(), former = former), "t2")
        val twin = mine.copy(id = "n1", body = "Imported")
        assertEquals(mapOf("n2" to "c2"), found(twin, mine.copy(id = "n2")))
        assertEquals(mapOf("n2" to "c2"), found(mine.copy(id = "n2", body = "Changed since")))
        val none = emptyMap<String, String>()
        assertEquals(none, found(twin, twin.copy(id = "n3")))
        assertEquals(none, found(mine.copy(id = "n2"), former = emptyList()))
        assertEquals(none, found(mine.copy(id = "n2", at = "2026-12-16T11:00:00.001Z")))
        assertEquals(none, found(mine.copy(id = "n2", own = false)))
        // Still there itself: its edit is no other's.
        assertEquals(none, found(mine, twin))
        // Never moved, and the comment deleted elsewhere: its edit isn't its twin's either.
        val onHere = mapOf("c2" to CommentEdit("New", "Booked them.", "t2", at))
        assertEquals(none, movedEdits(onHere, CardComments(listOf(twin), former = emptyList()), "t2"))
    }
}
