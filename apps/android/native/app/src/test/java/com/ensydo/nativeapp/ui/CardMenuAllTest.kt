package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.WhenChip
import com.ensydo.nativeapp.notes.FakeNotesCore
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.whenPages
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.CircleSlash
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.lucide.ListChecks
import com.ensydo.nativeapp.ui.lucide.ListTree
import com.ensydo.nativeapp.ui.lucide.MessageSquarePlus
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.Quote
import com.ensydo.nativeapp.ui.lucide.Pin
import com.ensydo.nativeapp.ui.lucide.Signature
import com.ensydo.nativeapp.ui.lucide.Tag
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The task card's ⋯ with everything in it at once (J5kS2vqn), in the web's order. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardMenuAllTest {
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

    private val task = TaskRow("t1", "Send the invoice", done = false, listId = "work", parent = "p1")
    private val calls = mutableListOf<String>()
    private val dates = WhenModel.parse(
        JSONObject(
            """{"row":{"start":{"date":"2026-12-24","days":1,"word":"tomorrow"}},"picker":{"quick":[{"kind":"today","date":"2026-12-23","on":false},{"kind":"evening","date":"2026-12-23","on":false},""" +
                """{"kind":"tomorrow","date":"2026-12-24","on":true},{"kind":"nextWeek","date":"2026-12-28","on":false}]}}""",
        ),
    )
    private val facts = CardFacts(
        whenChip = WhenChip(start = DateFact("2026-12-24", null, 1, "tomorrow")),
        priority = 2,
        tags = listOf("money"),
        assignee = CardAssignee("u1", "Alex Kim", you = false, color = "teal", letters = "AK"),
        wontDo = true,
    )
    private val attach = listOf("camera" to "Take a photo", "photos" to "Photos", "files" to "Files").map { (id, name) ->
        CardMenuEntry("attach-$id", name, LucidePaths.Paperclip) { calls += "attach:$id" }
    }

    /** What comes a frame after the menu opened (Mentioned in). */
    private var late by mutableStateOf(emptyList<CardMenuEntry>())

    private fun show(task: TaskRow? = this.task) {
        compose.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    var open by remember { mutableStateOf(true) }
                    if (open) Card(task) { open = false }
                }
            }
        }
        compose.waitForIdle()
    }

    @Composable
    private fun Card(task: TaskRow?, onClosed: () -> Unit) = TaskCardOverlay(
        req = CardRequest(task, CardOrigin.None, text = if (task == null) "Send the invoice" else ""),
        listName = "Work",
        inInbox = false,
        rowRect = { null },
        onSave = {},
        onRename = { _, _ -> },
        facts = facts,
        onDone = {
            calls += "closed"
            onClosed()
        },
        onCheckOff = { calls += "done" },
        onUncheck = {},
        onPin = { _, on -> calls += "pin:$on" },
        onDelete = { calls += "delete" },
        onPriority = { _, p -> calls += "priority:$p" },
        onDraftPriority = { p -> calls += "draft:$p" },
        onDraw = if (task == null) ({ calls += "drawing" }) else null,
        onTags = { calls += "tags" },
        onAssignee = { calls += "assignee" },
        onConvert = { _, _ -> calls += "convert" },
        onDuplicate = { calls += "duplicate" },
        onUnnest = { calls += "unnest" },
        dates = dates,
        onWhen = { calls += "when" },
        onQuickDay = { calls += "day:${it.kind}" },
        attachFrom = attach,
        checklist = CardChecklist(allowed = true),
        onChecklist = { _, tap -> calls += "checklist:${(tap as ChecklistTap.Mode).on}" },
        pages = pages(task != null),
        moreEntries = if (task == null) emptyList() else listOf(
            CardMenuEntry("copy-link", "Copy link", LucidePaths.Link2, stays = true) { calls += "link" },
            CardMenuEntry("add-to-calendar", "Add to calendar", LucidePaths.CalendarPlus) { calls += "calendar" },
            CardMenuEntry("follow", "Follow", LucidePaths.Bell, stays = true) { calls += "follow" },
        ) + late,
        onOpenTask = { calls += "open:$it" },
        comments = if (task == null) null else { m -> Box(m) },
        startMore = true,
        // (The real one is on the JVM only with -PrustLib: without it the empty description isn't drawn.)
        notesCore = FakeNotesCore(),
    )

    /** The sub-menus as the app gives them (TaskPages.kt), with what's picked noted. */
    private fun pages(saved: Boolean): CardPages {
        fun page(tag: String, pick: String, one: Boolean): SheetPageBody = { nav ->
            PickPage(tag, tag, nav) {
                PickGroup(listOf(PickRow(pick, pick) { calls += pick; if (one) nav.done() }))
            }
        }
        return CardPages(
            tags = page("tags-page", "tag-option", one = false),
            assignee = page("assign-page", "assign-u2", one = true),
            dates = { first -> whenPages(dates, first, { calls += "edit" }) },
            move = if (!saved) null else ({ _ -> page("move-page", "move-to-garden", one = true) }),
        )
    }

    private fun page(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true)

    private fun systemBack() {
        androidx.test.espresso.Espresso.pressBack()
        compose.waitForIdle()
    }

    private fun node(id: String) = compose.onNodeWithTag("menu-$id", useUnmergedTree = true)

    private fun tap(id: String) {
        node(id).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun tags(): List<String> = compose
        .onAllNodes(SemanticsMatcher("an entry") { it.tag()?.let { t -> t.startsWith("menu-") && !t.endsWith("-value") } == true }, useUnmergedTree = true)
        .fetchSemanticsNodes().map { it.config[SemanticsProperties.TestTag].removePrefix("menu-") }

    // @feature:tasks.context-menu
    @Test
    fun everythingIsThereAtOnce() {
        show()
        val all = setOf(
            "subtask", "checklist", "tags", "comment", "attach", "drawing",
            "when", "day-today", "day-evening", "day-tomorrow", "priority", "priority-3", "priority-2", "priority-1", "priority-0", "assign",
            "done", "pin", "move", "copy-link", "duplicate",
            "more", "delete",
        )
        assertEquals(all, tags().toSet())
        assertEquals("each once", all.size, tags().size)
        assertEquals("Delete is last", "delete", tags().last())
    }

    // @feature:tasks.context-menu
    @Test
    fun theRestIsBehindMore() {
        show()
        val rest = listOf("to-note", "unnest", "add-to-calendar", "follow", "wontdo")
        assertEquals(listOf("more", "delete"), tags().takeLast(2))
        assertTrue(tags().none { it in rest })
        tap("more")
        assertEquals(rest.toSet(), tags().toSet())
        tap("follow")
        assertEquals(listOf("follow"), calls)
        // It stays, and its arrow leads back to the menu.
        node("follow").assertExists()
        compose.onNodeWithTag("page-back").performClick()
        compose.waitForIdle()
        node("more").assertExists()
    }

    // @feature:tasks.mentioned-in
    @Test
    fun whatComesLateIsLastAndItsTaskOpensOnceTheCardIsClosed() {
        show()
        tap("more")
        val before = tags()
        val mentions: SheetPageBody = { nav ->
            PickPage("mentions-page", "Mentioned in", nav) { PickGroup(listOf(PickRow("mention", "Measurements") { nav.openTask("t2") })) }
        }
        late = listOf(CardMenuEntry("mentions", "Mentioned in (1)", LucidePaths.Quote, page = mentions, late = true) {})
        compose.waitForIdle()
        assertEquals("it moves no other row", before + "mentions", tags())
        tap("mentions")
        page("mention").performClick()
        compose.waitForIdle()
        assertEquals(listOf("open:t2"), calls.filter { it.startsWith("open:") })
        assertEquals("closed first", listOf("closed", "open:t2"), calls.sortedBy { it != "closed" })
        assertEquals(emptyList<String>(), tags())
    }

    // @feature:tasks.priority
    @Test
    fun aPriorityIsOneTapAndTheMenuStays() {
        show()
        node("priority-2").assertIsSelected()
        tap("priority-3")
        assertEquals(listOf("priority:3"), calls)
        node("priority-3").assertExists()
    }

    @Test
    fun aDayIsOneTapAndItsRowOpensThePickerAsAPage() {
        show()
        node("day-tomorrow").assertIsSelected()
        tap("day-evening")
        assertEquals(listOf("day:evening"), calls)
        tap("when")
        page("when-page").assertExists()
        assertTrue("done" !in tags())
        page("page-back").performClick()
        compose.waitForIdle()
        node("done").assertExists()
    }

    /** A quick day in When is all most tasks need: it closes the menu, When's page with it (cCs95fCa). */
    // @feature:tasks.due-date
    @Test
    fun aQuickDayInWhensPageClosesTheMenu() {
        show()
        tap("when")
        assertEquals("small", 0, compose.onAllNodes(androidx.compose.ui.test.hasTestTag("tile-time")).fetchSemanticsNodes().size)
        page("pick-today").performClick()
        compose.waitForIdle()
        assertEquals(listOf("edit"), calls)
        page("when-page").assertDoesNotExist()
        assertEquals(emptyList<String>(), tags())
    }

    /** One rule for every sub-menu (wM1LjWFu): it's a page of the menu, and its arrow and the back gesture lead back to it. */
    // @feature:tasks.context-menu
    @Test
    fun theArrowAndTheBackGestureLeadBackToTheMenu() {
        show()
        for ((id, tag) in listOf("when" to "when-page", "priority" to "priority-page", "assign" to "assign-page", "tags" to "tags-page", "move" to "move-page", "attach" to "attach-menu")) {
            for (back in listOf({ page("page-back").performClick(); compose.waitForIdle() }, ::systemBack)) {
                tap(id)
                page(tag).assertExists()
                back()
                page(tag).assertDoesNotExist()
                node("delete").assertExists()
            }
        }
        assertEquals(emptyList<String>(), calls)
    }

    /** A pick that leaves nothing more to pick goes back to the menu by itself; tags stay for the next one. */
    // @feature:tasks.context-menu
    @Test
    fun aSinglePickGoesBackToTheMenuAndTagsStay() {
        show()
        for ((id, tag, pick) in listOf(Triple("priority", "priority-page", "menu-priority-1"), Triple("assign", "assign-page", "assign-u2"), Triple("move", "move-page", "move-to-garden"))) {
            tap(id)
            page(pick).performClick()
            compose.waitForIdle()
            page(tag).assertDoesNotExist()
            node("delete").assertExists()
        }
        tap("tags")
        page("tag-option").performClick()
        compose.waitForIdle()
        page("tags-page").assertExists()
        assertEquals(listOf("priority:1", "assign-u2", "move-to-garden", "tag-option"), calls)
    }

    /** Pin and Copy link leave nothing to go on with elsewhere: the menu stays, as it does for a day. */
    // @feature:tasks.pin
    @Test
    fun pinAndCopyLinkLeaveTheMenuOpen() {
        show()
        tap("pin")
        tap("copy-link")
        assertEquals(listOf("pin:true", "link"), calls)
        node("delete").assertExists()
    }

    @Test
    fun attachOpensItsPageInTheSheet() {
        show()
        tap("attach")
        assertTrue("attach-files" in tags() && "done" !in tags())
        tap("attach-files")
        assertEquals(listOf("attach:files"), calls)
        assertEquals("closed: it goes on in the task", emptyList<String>(), tags())
    }

    @Test
    fun checklistTurnsTheCardsOnAndClosesTheMenu() {
        show()
        tap("checklist")
        assertEquals(listOf("checklist:true"), calls)
        assertEquals(emptyList<String>(), tags())
    }

    @Test
    fun whatTheAppCantDoYetIsGreyedOut() {
        show()
        node("subtask").assertIsNotEnabled()
        node("drawing").assertIsNotEnabled()
    }

    // @feature:tasks.add-card-picks
    @Test
    fun aNewTasksHasTheSameButWhatNeedsTheTask() {
        show(null)
        val add = listOf("checklist", "tags", "attach", "drawing")
        val set = listOf("when", "day-today", "day-evening", "day-tomorrow", "priority", "priority-3", "priority-2", "priority-1", "priority-0", "assign")
        assertEquals(add + set, tags())
        node("day-tomorrow").assertIsSelected()
        node("priority-2").assertIsSelected()
    }

    // @feature:tasks.add-card-picks
    @Test
    fun aNewTasksPicksGoToItsDraft() {
        show(null)
        tap("day-evening")
        tap("priority-3")
        for ((id, tag, pick) in listOf(Triple("tags", "tags-page", "tag-option"), Triple("assign", "assign-page", "assign-u2"))) {
            tap(id)
            page(pick).performScrollTo().performClick()
            compose.waitForIdle()
            if (id != "assign") systemBack()
            page(tag).assertDoesNotExist()
        }
        tap("drawing")
        assertEquals(listOf("day:evening", "draft:3", "tag-option", "assign-u2", "drawing"), calls)
        compose.onNodeWithTag("detail-more").performClick()
        compose.waitForIdle()
        tap("attach")
        tap("attach-files")
        assertEquals("attach:files", calls.last())
        compose.onNodeWithTag("detail-more").assertExists()
    }

    /** What can be tapped is at least 48 dp each way, also in large text and on a small phone. */
    private fun assertTargets() {
        val density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
        val small = compose
            .onAllNodes(SemanticsMatcher("tappable") { SemanticsActions.OnClick in it.config && it.tag()?.startsWith("menu-") == true }, useUnmergedTree = true)
            .fetchSemanticsNodes()
            .filter { it.size.width < 48 * density - 1 || it.size.height < 48 * density - 1 }
            .map { "${it.config[SemanticsProperties.TestTag]} ${it.size}" }
        assertEquals(emptyList<String>(), small)
    }

    @Test
    fun everyTargetIsFingerSized() {
        show()
        assertTargets()
    }

    @Test
    @Config(qualifiers = "w320dp-h640dp-xxhdpi", fontScale = 1.5f)
    fun everyTargetIsFingerSizedOnASmallPhoneInLargeText() {
        show()
        assertTargets()
    }

    @Test
    @Config(qualifiers = "w320dp-h640dp-xxhdpi", fontScale = 1.5f)
    fun aNewTasksTargetsAreFingerSizedOnASmallPhoneInLargeText() {
        show(null)
        assertTargets()
    }

    @Test
    fun screenshotNewTask() {
        show(null)
        captureScreenRoboImage("screenshots/new-task-more-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotNewTaskDark() {
        show(null)
        captureScreenRoboImage("screenshots/new-task-more-dark.png")
    }

    @Test
    fun screenshot() {
        show()
        captureScreenRoboImage("screenshots/task-card-more-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        captureScreenRoboImage("screenshots/task-card-more-dark.png")
    }

    @Test
    @Config(fontScale = 1.5f)
    fun screenshotLargeText() {
        show()
        captureScreenRoboImage("screenshots/task-card-more-large-text.png")
    }

    /** As it would rest half open first (the app opens it whole): what's in reach then. */
    @Test
    fun screenshotHalfOpen() {
        val p = LucidePaths
        fun e(id: String, label: String, icon: List<String>, enabled: Boolean = true) = CardMenuEntry(id, label, icon, destructive = id == "delete", enabled = enabled) {}
        compose.setContent {
            EnsydoTheme {
                val c = LocalColors.current
                Box(Modifier.fillMaxSize().background(c.background))
                EnsydoSheet(visible = true, onDismiss = {}, half = true) {
                    CardMenuPages(
                        listOf(
                            e("subtask", "Subtask", p.ListTree, false), e("checklist", "Checklist", p.ListChecks), e("tags", "Tag", p.Tag),
                            e("comment", "Comment", p.MessageSquarePlus), e("attach", "Attach", p.Paperclip), e("drawing", "Drawing", p.Signature, false),
                            e("done", "Done", p.Check), e("pin", "Pin", p.Pin), e("move", "Move", p.FolderInput), e("copy-link", "Link", p.Link2), e("duplicate", "Duplicate", p.Copy),
                            e("follow", "Follow", p.Bell), e("wontdo", "Won’t do", p.CircleSlash), e("delete", "Delete task", p.Trash2),
                        ),
                        onPick = {},
                        title = task.title,
                        headingTag = "more-menu",
                        set = MenuSet(
                            whenPage = {},
                            whenChip = facts.whenChip,
                            days = dates.quick,
                            priorities = listOf(3, 2, 1, 0).map { n -> CardMenuEntry("priority-$n", listOf("None", "Low", "Medium", "High")[n], p.Flag, tint = c.priority(n), checked = n == 2) {} },
                            assignee = facts.assignee,
                            assigns = true,
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/task-card-more-half-open.png")
    }
}

private fun SemanticsNode.tag() = config.getOrElseNullable(SemanticsProperties.TestTag) { null }
