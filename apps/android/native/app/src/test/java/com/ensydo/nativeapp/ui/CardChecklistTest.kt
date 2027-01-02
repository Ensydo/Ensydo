package com.ensydo.nativeapp.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.click
import com.ensydo.nativeapp.testing.assertTapRoom
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.state.ToggleableState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.performSemanticsAction
import com.ensydo.nativeapp.CardChecklist
import com.ensydo.nativeapp.CheckLine
import com.ensydo.nativeapp.Progress
import com.ensydo.nativeapp.TaskRow
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.testing.composeRule
import com.ensydo.nativeapp.tips.Tips
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.notes.NoteLinkContext
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.notes.awaitNotes
import com.github.takahirom.roborazzi.captureScreenRoboImage
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.text.TextRange
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A task's checklist on its card as the web's: the band's toggle, the lines under the notes, a box ticks one, the field adds one. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class CardChecklistTest {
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

    private val task = TaskRow("t1", "Shop", done = false, listId = "l1")
    private val on = CardChecklist(
        open = listOf(CheckLine("c1", "Oat milk", false), CheckLine("c2", "Bread", false)),
        done = listOf(CheckLine("c3", "Eggs", true)),
        on = true,
        progress = Progress(1, 3),
        allowed = true,
    )
    private val heard = mutableListOf<String>()

    private val notes = """{"doc":{"type":"doc","content":[{"type":"paragraph"}]},"rows":[{"path":[0],"kind":"paragraph","level":0,"depth":0,"marker":{"type":"none"},"quote":0,"text":"","spans":[],"links":[]}]}"""
    private val core = object : NotesCore {
        override fun open(markdown: String) = notes

        /** The core's, for a text that's a link to x.org and no more, or has `[text](url)` with a web address in it. */
        override fun titleLinks(title: String) =
            if (title.startsWith("https://x.org")) "[{\"from\":0,\"to\":${title.length},\"text\":\"$title\",\"url\":\"$title\"}]"
            else Regex("\\[([^]]+)]\\((https?:[^)]+)\\)").findAll(title).joinToString(",", "[", "]") {
                "{\"from\":${it.range.first},\"to\":${it.range.last + 1},\"text\":\"${it.groupValues[1]}\",\"url\":\"${it.groupValues[2]}\"}"
            }
        override fun replaceTitleLink(title: String, from: Int, to: Int, text: String, href: String?) =
            title.replaceRange(from, to, if (href == null) text else "[$text]($href)")
        override fun edit(doc: String, caret: String, edit: String) = error("nothing is typed here")
    }

    /** (An edit's text only: what it was before is for its links' titles.) */
    private fun ChecklistTap.said() = if (this is ChecklistTap.Edit) "Edit(line=$line, text=$text)" else toString()

    private var shown by mutableStateOf(on)

    /** The app on screen or off it, as the card sees it. */
    private val owner = object : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this).apply { currentState = Lifecycle.State.RESUMED }
    }

    private val lines = memoryLines()

    /** Whether the core's answer to an edit is there at once; else a test brings it. */
    private var editsArrive = true

    private fun show(checklist: CardChecklist = on, answer: Boolean = false, text: Float = 1f, links: NoteLinkContext = NoteLinkContext.None, content: (@Composable () -> Unit) -> Unit = { compose.setContent(it) }) {
        content {
            shown = checklist
            val normal = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(normal.density, normal.fontScale * text), LocalLifecycleOwner provides owner, LocalCardLines provides lines) { EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    TaskCardOverlay(
                        req = CardRequest(task, CardOrigin.None),
                        listName = "Travel",
                        inInbox = false,
                        rowRect = { null },
                        onSave = {},
                        onRename = { _, _ -> },
                        body = "",
                        notesCore = core,
                        links = links,
                        onOpenTask = { opened += "task $it" },
                        onDone = {},
                        onCheckOff = {},
                        onUncheck = {},
                        checklist = if (answer) shown else checklist,
                        onChecklist = { t, tap ->
                            heard += "${t.id}:${tap.said()}"
                            // As the core answers the toggle: the checklist on, no lines yet.
                            if (answer && tap is ChecklistTap.Mode) shown = shown.copy(on = tap.on)
                            // And a line added below another, its text, and its end.
                            if (answer) shown = shown.copy(
                                open = when (tap) {
                                    is ChecklistTap.AddBelow -> shown.open.toMutableList().apply { add(indexOfFirst { it.id == tap.after } + 1, CheckLine(tap.line, tap.text, false)) }
                                    is ChecklistTap.Edit -> shown.open.map { if (it.id == tap.line && editsArrive) it.copy(text = tap.text) else it }
                                    is ChecklistTap.Delete -> shown.open.filter { it.id != tap.line }
                                    else -> shown.open
                                },
                            )
                        },
                    )
                }
            } }
        }
        // The core reads the notes beside the main thread, and what's under them comes with them: a line can't be touched before.
        compose.waitUntil(10_000) { compose.onAllNodesWithTag("notes-editor").fetchSemanticsNodes().isNotEmpty() }
    }

    // @feature:tasks.checklist
    @Test
    fun theHeadingSaysHowManyAreDone() {
        show()
        compose.waitForIdle()
        val text = compose.onNodeWithTag("checklist-count").fetchSemanticsNode().config[SemanticsProperties.Text]
        assertEquals(listOf("Checklist 1/3"), text.map { it.text })
        compose.onNodeWithTag("checklist-done-list").assertExists()
    }

    // @feature:tasks.checklist
    @Test
    fun aBoxTicksALineAndTheFieldAddsOne() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-check-c1").performClick()
        compose.onNodeWithTag("checklist-check-c3").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Butter")
        compose.onNodeWithTag("checklist-add").enterAsText()
        // The done lines fold away.
        compose.onNodeWithTag("checklist-done").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-done-list").assertDoesNotExist()
        assertEquals(
            listOf("t1:Tick(line=c1, done=true)", "t1:Tick(line=c3, done=false)", "t1:Add(text=Butter)"),
            heard,
        )
    }

    // Android ends the app once it's left, the field still in focus (8nq2R9Xq): the line is back in it,
    // not lost, and not added as well.
    // @feature:tasks.checklist
    @Test
    fun aLineNotAddedYetIsThereAfterTheAppWasEnded() {
        val restore = StateRestorationTester(compose)
        show { restore.setContent(it) }
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Butt")
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        restore.emulateSavedInstanceStateRestore()
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        compose.waitUntil(10_000) { compose.onAllNodesWithTag("notes-editor").fetchSemanticsNodes().isNotEmpty() }
        val field = compose.onNodeWithTag("checklist-add")
        assertEquals("Butt", field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        assertEquals(emptyList<String>(), heard)
        field.performClick()
        field.performTextInputSelection(TextRange(4))
        field.performTextInput("er")
        field.enterAsText()
        compose.waitForIdle()
        assertEquals(listOf("t1:Add(text=Butter)"), heard)
    }

    // @feature:tasks.checklist
    @Test
    fun aLineBeingEditedIsSavedAsTheAppIsLeft() {
        show()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)"), heard)
    }

    // The battery out with the card open: what a pause saved is all there is.
    // @feature:tasks.checklist
    @Test
    fun aLineBeingEditedIsSavedAfterAPause() {
        show()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)"), heard)
    }

    // Another device moves or deletes the task: its card goes with the line in focus, right after a key.
    // @feature:tasks.checklist
    @Test
    fun aLineBeingEditedIsKeptAsTheCardGoes() {
        var there by mutableStateOf(true)
        show { content -> compose.setContent { if (there) content() } }
        compose.mainClock.autoAdvance = false
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Oat milk, two")
        compose.mainClock.advanceTimeByFrame()
        assertEquals(emptyList<String>(), heard)
        compose.runOnIdle { there = false }
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(100)
        compose.onNodeWithTag("checklist").assertDoesNotExist()
        assertEquals(listOf("t1:Edit(line=c1, text=Oat milk, two)"), heard)
    }

    // Saved as the app was left, another device's edit since isn't written over as the field is (8nq2R9Xq).
    // @feature:tasks.checklist
    @Test
    fun aLineSavedAsTheAppWasLeftDoesntOverwriteALaterEdit() {
        show()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        compose.runOnIdle { shown = on.copy(open = on.open.map { if (it.id == "c1") it.copy(text = "Oat milk") else it }) }
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)"), heard)
        assertEquals("Oat milk", compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
    }

    // An emptied line isn't deleted for looking at another app: only when the field is left.
    // @feature:tasks.checklist
    @Test
    fun anEmptiedLineStaysAsTheAppIsLeft() {
        show()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("")
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        assertEquals(emptyList<String>(), heard)
    }

    // @feature:tasks.checklist-mode
    @Test
    fun theBandsToggleTurnsTheNotesIntoAChecklistAndBack() {
        show(CardChecklist(allowed = true))
        compose.waitForIdle()
        compose.onNodeWithTag("checklist").assertDoesNotExist()
        compose.onNodeWithTag("checklist-toggle").performClick()
        // The toggle waits for the notes' editor, which answers off the main thread.
        compose.await { heard.any { "Mode" in it } }
        compose.waitForIdle()
        assertEquals(listOf("t1:Mode(on=true, body=, was=)"), heard)
    }

    // TalkBack says whether it's on, and what a double tap does.
    // @feature:tasks.checklist-mode
    @Test
    fun theBandsToggleSaysItsState() {
        var on by mutableStateOf(false)
        compose.setContent { EnsydoTheme { ChecklistToggle(on, {}) } }
        val said = { compose.onNodeWithTag("checklist-toggle").fetchSemanticsNode().config }
        assertEquals(ToggleableState.Off, said()[SemanticsProperties.ToggleableState])
        assertEquals(Role.Switch, said()[SemanticsProperties.Role])
        assertEquals("Turn into a checklist", said()[SemanticsActions.OnClick].label)
        compose.runOnIdle { on = true }
        compose.waitForIdle()
        assertEquals(ToggleableState.On, said()[SemanticsProperties.ToggleableState])
        assertEquals("Back to a plain description", said()[SemanticsActions.OnClick].label)
    }

    // Turning the checklist on opens the keyboard on its add field (Xy5okTUc).
    // @feature:tasks.checklist-mode
    @Test
    fun turningItOnFocusesTheAddField() {
        show(CardChecklist(allowed = true), answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-toggle").performClick()
        // The toggle waits for the notes' editor, which answers off the main thread.
        compose.await { heard.any { "Mode" in it } }
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-add").assertIsFocused()
    }

    // The first one ever is explained once: the core is asked, with the task it's on.
    // @feature:onboarding.tips
    @Test
    fun turningItOnAsksForItsExplanation() {
        val asked = mutableListOf<org.json.JSONObject>()
        Tips.clear()
        Tips.attach { build -> asked += build(); true }
        try {
            show(CardChecklist(allowed = true), answer = true)
            compose.waitForIdle()
            compose.onNodeWithTag("checklist-toggle").performClick()
            compose.await { asked.any { it.getString("event") == "explain" } }
            val e = asked.single { it.getString("event") == "explain" }
            assertEquals("explain-checklist" to "t1", e.getString("id") to e.getString("task"))
        } finally {
            Tips.clear()
        }
    }

    /** With no field focused in between, the keyboard would close and open again (9hSUMEKu). */
    // @feature:tasks.checklist-mode
    @Test
    fun turningItOnOrOffWhileTypingAlwaysHasAFieldFocused() {
        show(CardChecklist(allowed = true), answer = true)
        compose.onNodeWithTag("card-title").performClick()
        compose.waitForIdle()
        fun toggle(until: () -> Boolean) {
            compose.onNodeWithTag("checklist-toggle").performClick()
            var frames = 0
            while (!until()) {
                check(++frames < 2000)
                assertEquals("frame $frames", 1, writing())
                Thread.sleep(2)
            }
            assertEquals(1, writing())
        }
        toggle { compose.onAllNodes(hasTestTag("checklist-add") and isFocused()).fetchSemanticsNodes().isNotEmpty() }
        toggle { compose.onAllNodesWithTag("checklist").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithTag("card-title").assertIsFocused()
    }

    private fun writing() = compose.onAllNodes(isFocused() and hasSetTextAction()).fetchSemanticsNodes().size

    // A line typed but not entered is kept when the card's ✓ closes it, as the web adds it on blur (Xy5okTUc).
    // @feature:tasks.checklist
    @Test
    fun theCardsCheckKeepsALineStillBeingTyped() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Butter")
        compose.onNodeWithTag("new-task-save").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Add(text=Butter)"), heard)
    }

    // A key right after Enter, before the screen has drawn the empty field: the line just sent isn't added a second time.
    // @feature:tasks.checklist
    @Test
    fun aKeyRightAfterEnterDoesNotAddTheLineTwice() {
        show()
        compose.waitForIdle()
        val field = compose.onNodeWithTag("checklist-add")
        field.performClick()
        field.performTextInput("Butter")
        compose.waitForIdle()
        enterThen(field, Key.Backspace)
        compose.waitForIdle()
        compose.onNodeWithTag("new-task-save").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Add(text=Butter)"), heard)
    }

    // A line still being typed is added before the toggle turns the checklist off, as the web's blur does (Xy5okTUc).
    // @feature:tasks.checklist-mode
    @Test
    fun turningItOffKeepsALineStillBeingTypedFirst() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Butter")
        compose.onNodeWithTag("checklist-toggle").performClick()
        // The toggle waits for the notes' editor, which answers off the main thread.
        compose.await { heard.any { "Mode" in it } }
        compose.waitForIdle()
        assertEquals(listOf("t1:Add(text=Butter)", "t1:Mode(on=false, body=, was=)"), heard)
    }

    // @feature:tasks.checklist-mode
    @Test
    fun aNoteHasNoToggle() {
        show(CardChecklist(allowed = false))
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-toggle").assertDoesNotExist()
    }

    // @feature:tasks.checklist
    @Test
    fun theCoresCardGivesTheLinesOpenAndDone() {
        val json = org.json.JSONObject(
            """{"row":{"id":"t1","title":"Shop","done":false,"kind":"task"},"body":"","checklistMode":true,
               "checklist":[{"id":"c1","text":"Oat milk","done":false}],"checklistDone":[{"id":"c3","text":"Eggs","done":true}],
               "checklistProgress":{"done":1,"total":2},"checklistAllowed":true}""".trimIndent(),
        )
        val c = CardModel.parse(json).checklist
        assertEquals(listOf("c1"), c.open.map { it.id })
        assertEquals(listOf("c3"), c.done.map { it.id })
        assertTrue(c.on && c.allowed)
        assertEquals(Progress(1, 2), c.progress)
        val note = CardModel.parse(org.json.JSONObject("""{"row":{"id":"n","title":"","done":false,"kind":"note"},"body":""}""")).checklist
        assertFalse(note.allowed)
        assertEquals(null, note.progress)
    }

    // A tap on a line's text edits it; leaving it keeps it as the core's Edit, and emptied it's deleted (gohxtBNy).
    // @feature:tasks.checklist
    @Test
    fun aLinesTextIsEditedInPlace() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.onNodeWithTag("checklist-text-c2").performTextReplacement("  ")
        compose.onNodeWithTag("checklist-text-c2").enterAsText()
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)", "t1:Delete(line=c2)"), heard)
    }

    // Enter on a keyboard with keys adds the line, and in one puts a new one below it, as the on-screen one's does (B7IuJ8sg).
    // @feature:tasks.checklist
    @Test
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    fun enterOnAKeyboardAddsTheLine() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Butter")
        compose.onNodeWithTag("checklist-add").performKeyInput { pressKey(Key.Enter) }
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.onNodeWithTag("checklist-text-c1").performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
        assertEquals(listOf("t1:Add(text=Butter)", "t1:Edit(line=c1, text=Soy milk)"), heard)
        assertEquals(listOf("Soy milk", "", "Bread"), openTexts())
    }

    /** The field typed in. */
    private fun typing() = compose.onNode(isFocused() and hasSetTextAction())

    private fun tagOfTyping() = typing().fetchSemanticsNode().config[SemanticsProperties.TestTag]

    /** What the open lines say, top to bottom. */
    private fun openTexts() = compose.onAllNodes(androidx.compose.ui.test.SemanticsMatcher("a line's text") { it.config.getOrElseNullable(SemanticsProperties.TestTag) { null }?.startsWith("checklist-text-") == true })
        .fetchSemanticsNodes().sortedBy { it.positionInRoot.y }.map { it.config[SemanticsProperties.EditableText].text }
        .dropLast(shown.done.size)

    /** What was heard, the new lines' random IDs told apart as n1, n2 … */
    private fun heardOf(): List<String> {
        val ids = mutableListOf<String>()
        return heard.map { h ->
            Regex("[0-9a-f]{8}-[0-9a-f-]{27}").replace(h) { m -> if (m.value !in ids) ids += m.value; "n${ids.indexOf(m.value) + 1}" }
        }
    }

    // Enter in a line: a new one right below it with the cursor in it. Each is written once it says something, as one
    // change, and the last one, left empty, never (5o1XdPt2).
    // @feature:tasks.checklist-enter
    @Test
    fun enterInALinePutsANewOneBelowIt() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").enterAsText()
        compose.waitForIdle()
        assertEquals(listOf("Oat milk", "", "Bread"), openTexts())
        assertEquals("", typing().fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        compose.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        assertEquals("nothing is written for an empty one", emptyList<String>(), heard)
        typing().performTextInput("Butter")
        typing().enterAsText()
        compose.waitForIdle()
        typing().performTextInput("Jam")
        typing().enterAsText()
        compose.waitForIdle()
        assertEquals(listOf("Oat milk", "Butter", "Jam", "", "Bread"), openTexts())
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        compose.waitForIdle()
        assertEquals(listOf("Oat milk", "Butter", "Jam", "Bread"), openTexts())
        assertEquals(listOf("t1:AddBelow(after=c1, line=n1, text=Butter)", "t1:AddBelow(after=n1, line=n2, text=Jam)"), heardOf())
    }

    // Typed on after a pause has written it, it's the same line: no second one, and the cursor stays.
    // @feature:tasks.checklist-enter
    @Test
    fun aNewLineWrittenWhileItsTypedInGoesOnAsTheSameLine() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.onNodeWithTag("checklist-text-c2").enterAsText()
        compose.waitForIdle()
        typing().performTextInput("But")
        compose.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        compose.waitForIdle()
        typing().performTextInput("ter")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("Oat milk", "Bread", "Butter"), openTexts())
        assertEquals(listOf("t1:AddBelow(after=c2, line=n1, text=But)", "t1:Edit(line=n1, text=Butter)"), heardOf())
    }

    // As on the web: the text stays whole, wherever the cursor is in it, and what's selected stays too.
    // @feature:tasks.checklist-enter
    @Test
    fun enterInTheMiddleOfALineLeavesItsTextWhole() {
        show(answer = true)
        compose.waitForIdle()
        for (at in listOf(TextRange(3), TextRange(0, 3))) {
            compose.onNodeWithTag("checklist-text-c1").performClick()
            compose.onNodeWithTag("checklist-text-c1").performTextInputSelection(at)
            compose.onNodeWithTag("checklist-text-c1").enterAsText()
            compose.waitForIdle()
            assertEquals(listOf("Oat milk", "", "Bread"), openTexts())
            assertEquals("", typing().fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        }
        assertEquals(emptyList<String>(), heard)
    }

    // As on the web: the cursor goes to "Add an item" and the empty line goes.
    // @feature:tasks.checklist-enter
    @Test
    fun enterInAnEmptyLineGoesToTheAddField() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").enterAsText()
        compose.waitForIdle()
        typing().enterAsText()
        compose.waitForIdle()
        assertEquals("checklist-add", tagOfTyping())
        assertEquals(listOf("Oat milk", "Bread"), openTexts())
        assertEquals("the new one was never written", emptyList<String>(), heard)
        // A done line's goes there too, and that line stays.
        compose.onNodeWithTag("checklist-text-c3").performClick()
        compose.onNodeWithTag("checklist-text-c3").enterAsText()
        compose.waitForIdle()
        assertEquals("checklist-add", tagOfTyping())
        // The field's own Enter with nothing typed does nothing.
        compose.onNodeWithTag("checklist-add").enterAsText()
        compose.onNodeWithTag("checklist-add").enterAsText()
        compose.waitForIdle()
        assertEquals("", typing().fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        assertEquals(emptyList<String>(), heard)
    }

    // The keyboard shows its real Enter key, and whichever way it sends it, it's Enter: as a text, a key or an action,
    // or with the word it corrects at the same time.
    // @feature:tasks.checklist-enter
    @Test
    fun everyKeyboardsEnterIsEnter() {
        val ways = mapOf<String, (android.view.inputmethod.InputConnection) -> Unit>(
            "a text" to { it.commitText("\n", 1) },
            "a key" to {
                it.sendKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_ENTER))
                it.sendKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, android.view.KeyEvent.KEYCODE_ENTER))
            },
            "an action" to { it.performEditorAction(android.view.inputmethod.EditorInfo.IME_ACTION_DONE) },
            "a corrected word" to {
                it.beginBatchEdit()
                it.setComposingRegion(0, 6)
                it.commitText("Butter", 1)
                it.commitText("\n", 1)
                it.endBatchEdit()
            },
        )
        showWithMenus()
        for ((way, send) in ways) {
            for (field in listOf("checklist-add", "checklist-text-c1")) {
                heard.clear()
                compose.onNodeWithTag(field).performClick()
                compose.onNodeWithTag(field).performTextReplacement(if (way == "a corrected word") "Buttre" else "Butter")
                compose.waitForIdle()
                val info = android.view.inputmethod.EditorInfo()
                val keyboard = compose.runOnIdle { view.onCreateInputConnection(info)!! }
                assertTrue("the real Enter key", info.imeOptions and android.view.inputmethod.EditorInfo.IME_FLAG_NO_ENTER_ACTION != 0)
                assertTrue(info.inputType and android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE != 0)
                compose.runOnUiThread { send(keyboard) }
                compose.waitForIdle()
                assertEquals("$way in $field", listOf(if (field == "checklist-add") "t1:Add(text=Butter)" else "t1:Edit(line=c1, text=Butter)"), heard)
                assertEquals("$way in $field: an empty field, typed in", "", typing().fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
                assertEquals("$way in $field", field == "checklist-add", tagOfTyping() == "checklist-add")
                // (Left empty, a new line is gone again.)
                compose.onNodeWithTag("checklist-add").performClick()
                compose.onNodeWithTag("checklist-text-c1").performClick()
                compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Oat milk")
                compose.onNodeWithTag("checklist-add").performClick()
                compose.waitForIdle()
            }
        }
    }

    // Several lines pasted stay one, as before.
    // @feature:tasks.checklist-enter
    @Test
    fun severalLinesPastedStayOne() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy\nmilk\n")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.onNodeWithTag("checklist-add").performTextInput("Jam\nButter\n")
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)"), heard)
        compose.onNodeWithTag("checklist-add").enterAsText()
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)", "t1:Add(text=Jam Butter)"), heard)
        assertEquals(listOf("Soy milk", "Bread"), openTexts())
    }

    // Typed on faster than the new line is drawn: that's the new line's, and the old one keeps its text.
    // @feature:tasks.checklist-enter
    @Test
    fun whatsTypedRightAfterEnterIsTheNewLines() {
        showWithMenus()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.waitForIdle()
        val keyboard = compose.runOnIdle { view.onCreateInputConnection(android.view.inputmethod.EditorInfo())!! }
        compose.runOnUiThread {
            keyboard.setSelection(8, 8)
            keyboard.commitText("\n", 1)
            keyboard.commitText("B", 1)
            keyboard.commitText("u", 1)
        }
        compose.waitForIdle()
        typing().performTextInput("tter")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:AddBelow(after=c1, line=n1, text=Butter)"), heardOf())
        assertEquals(listOf("Oat milk", "Butter", "Bread"), openTexts())
    }

    // And Enter again as fast: the next line, and in an empty one the add field.
    // @feature:tasks.checklist-enter
    @Test
    fun enterTwiceBeforeTheNewLineIsDrawnIsTwoLines() {
        showWithMenus()
        fun keys(vararg keys: String) {
            compose.onNodeWithTag("checklist-text-c1").performClick()
            compose.waitForIdle()
            val keyboard = compose.runOnIdle { view.onCreateInputConnection(android.view.inputmethod.EditorInfo())!! }
            compose.runOnUiThread {
                keyboard.setSelection(8, 8)
                keys.forEach { keyboard.commitText(it, 1) }
            }
            compose.waitForIdle()
        }
        keys("\n", "\n")
        assertEquals("checklist-add", tagOfTyping())
        assertEquals(listOf("Oat milk", "Bread"), openTexts())
        assertEquals(emptyList<String>(), heard)
        keys("\n", "Jam", "\n", "B", "u")
        typing().performTextInput("tter")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:AddBelow(after=c1, line=n1, text=Jam)", "t1:AddBelow(after=n1, line=n2, text=Butter)"), heardOf())
        assertEquals(listOf("Oat milk", "Jam", "Butter", "Bread"), openTexts())
    }

    // The keyboard stays open all the way, and the new line is over it.
    // @feature:tasks.checklist-enter
    @Test
    fun theKeyboardStaysAndTheNewLineIsInView() {
        showWithMenus(on.copy(open = (1..40).map { CheckLine("c$it", "Line $it", false) }, done = emptyList()))
        keyboard(900)
        val imm = org.robolectric.Shadows.shadowOf(view.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java))
        val end = compose.onNodeWithTag("checklist-text-c20")
        end.performScrollTo()
        end.performClick()
        compose.waitForIdle()
        assertTrue(imm.isSoftInputVisible)
        repeat(12) { n ->
            compose.mainClock.autoAdvance = false
            typing().performTextInput("New $n\u00a0")
            compose.mainClock.advanceTimeByFrame()
            typing().enterAsText()
            repeat(8) {
                compose.mainClock.advanceTimeByFrame()
                assertEquals("one field has the cursor, $n", 1, writing())
                assertTrue("open, $n", imm.isSoftInputVisible)
            }
            compose.mainClock.autoAdvance = true
            compose.waitForIdle()
            val line = typing().fetchSemanticsNode()
            assertEquals("", line.config[SemanticsProperties.EditableText].text)
            val root = compose.onNodeWithTag("checklist").fetchSemanticsNode().root!!.semanticsOwner.rootSemanticsNode.size.height
            assertTrue("in view and over the keyboard, $n: ${line.boundsInRoot}", line.boundsInRoot.height >= line.size.height - 1 && line.boundsInRoot.bottom <= root - 900)
        }
    }

    // The line above ticked while the new one is still empty: it stays where it is, and is written there.
    // @feature:tasks.checklist-enter
    @Test
    fun aNewLineStaysInItsPlaceAsTheOneAboveIsTicked() {
        show(answer = true)
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").enterAsText()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-check-c1").performClick()
        compose.runOnIdle { shown = on.copy(open = on.open.drop(1), done = on.done + CheckLine("c1", "Oat milk", true)) }
        compose.waitForIdle()
        typing().performTextInput("Butter")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Tick(line=c1, done=true)", "t1:AddBelow(after=null, line=n1, text=Butter)"), heardOf())
        assertEquals(listOf("Butter", "Bread"), openTexts())
    }

    @Test
    fun screenshotNewLine() {
        show(long)
        compose.awaitNotes()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").enterAsText()
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/task-card-checklist-new-line-light.png")
    }

    // Ticking a line still being typed in keeps what was typed first (gohxtBNy).
    // @feature:tasks.checklist
    @Test
    fun tickingALineBeingTypedKeepsItsText() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.onNodeWithTag("checklist-check-c1").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Edit(line=c1, text=Soy milk)", "t1:Tick(line=c1, done=true)"), heard)
    }

    // A swipe takes a line away; the shell's Undo puts it back (gohxtBNy).
    // @feature:tasks.checklist
    @Test
    fun aSwipeDeletesALine() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertEquals(listOf("t1:Delete(line=c2)"), heard)
    }

    // Only to the left, past a third of the line, and not while it's typed in (B7IuJ8sg).
    // @feature:tasks.checklist-swipe
    @Test
    fun aSwipeTheOtherWayOrWhileTypingDeletesNothing() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { swipeRight() }
        compose.waitForIdle()
        // A slow short pull springs back.
        compose.onNodeWithTag("checklist-text-c2").performTouchInput {
            down(centerRight)
            moveBy(androidx.compose.ui.geometry.Offset(-width * 0.2f, 0f))
            repeat(10) { moveBy(androidx.compose.ui.geometry.Offset.Zero, delayMillis = 50) }
            up()
        }
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), heard)
    }

    /** TalkBack: a box says its line and state, and offers what a swipe and a drag do (eTJgNVCf). */
    // @feature:tasks.checklist
    @Test
    fun aBoxIsItsLineAndHasWhatASwipeAndADragDo() {
        show()
        compose.waitForIdle()
        val open = compose.onNodeWithTag("checklist-check-c1").fetchSemanticsNode().config
        assertEquals(listOf(on.open[0].text), open[SemanticsProperties.ContentDescription])
        assertEquals(androidx.compose.ui.state.ToggleableState.Off, open[SemanticsProperties.ToggleableState])
        assertEquals(androidx.compose.ui.state.ToggleableState.On, compose.onNodeWithTag("checklist-check-c3").fetchSemanticsNode().config[SemanticsProperties.ToggleableState])
        val actions = open[SemanticsActions.CustomActions]
        assertEquals(listOf("Move down", "Delete item"), actions.map { it.label })
        compose.runOnUiThread { actions[0].action() }
        val last = compose.onNodeWithTag("checklist-check-c2").fetchSemanticsNode().config[SemanticsActions.CustomActions]
        assertEquals(listOf("Move up", "Delete item"), last.map { it.label })
        compose.runOnUiThread { actions[1].action() }
        assertEquals(listOf("t1:Move(line=c1, to=1)", "t1:Delete(line=c1)"), heard)
    }

    // @feature:tasks.checklist
    @Test
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    fun altAndAnArrowMoveALineAndTabLeavesItsField() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performKeyInput { withKeyDown(Key.AltLeft) { pressKey(Key.DirectionDown) } }
        compose.waitForIdle()
        assertEquals(listOf("t1:Move(line=c1, to=1)"), heard)
        // The first has no place above it, and an arrow alone moves the cursor.
        compose.onNodeWithTag("checklist-text-c1").performKeyInput { withKeyDown(Key.AltLeft) { pressKey(Key.DirectionUp) } }
        compose.onNodeWithTag("checklist-text-c1").performKeyInput { pressKey(Key.DirectionDown) }
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Move(line=c1, to=1)"), heard)
        compose.onNodeWithTag("checklist-text-c1").performKeyInput { pressKey(Key.Tab) }
        compose.waitForIdle()
        assertEquals(0, compose.onAllNodes(hasTestTag("checklist-text-c1") and isFocused()).fetchSemanticsNodes().size)
        assertEquals(listOf(on.open[0].text), listOf(compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config[SemanticsProperties.EditableText].text))
    }

    /** What's typed is read, not the field's name in its place. */
    // @feature:tasks.checklist
    @Test
    fun aTypedLineIsReadAsTyped() {
        show()
        compose.waitForIdle()
        fun named() = compose.onNodeWithTag("checklist-add").fetchSemanticsNode().config.contains(SemanticsProperties.ContentDescription)
        assertTrue(named())
        compose.onNodeWithTag("checklist-add").performTextInput("Butter")
        compose.waitForIdle()
        assertFalse(named())
    }

    /** Held still until it lifts, then moved by [by] px in steps. */
    private fun holdAndDrag(tag: String, by: Float) {
        compose.onNodeWithTag(tag).performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            repeat(5) { moveBy(Offset(0f, by / 5)) }
            up()
        }
        compose.waitForIdle()
    }

    private fun focused(tag: String) = compose.onAllNodes(hasTestTag(tag) and isFocused()).fetchSemanticsNodes().size == 1

    // Held anywhere, a line is dragged, and the core hears where it went, not an order (gohxtBNy, 7LkRk0aN).
    // @feature:tasks.checklist
    @Test
    fun holdingALineAnywhereDragsIt() {
        show()
        compose.waitForIdle()
        holdAndDrag("checklist-text-c1", 220f)
        holdAndDrag("checklist-check-c2", -220f)
        // Neither edited nor ticked by it.
        assertEquals(listOf("t1:Move(line=c1, to=1)", "t1:Move(line=c2, to=0)"), heard)
        assertFalse(focused("checklist-text-c1"))
    }

    // @feature:tasks.checklist
    @Test
    fun aHoldWithoutAMoveAndAQuickMoveDragNothing() {
        show()
        compose.waitForIdle()
        holdAndDrag("checklist-text-c1", 0f)
        compose.onNodeWithTag("checklist-text-c1").performTouchInput {
            down(center)
            repeat(5) { moveBy(Offset(0f, 44f)) }
            up()
        }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), heard)
        assertFalse(focused("checklist-text-c1"))
    }

    // The phone locked with a line held: it goes back, as no one dropped it.
    // @feature:tasks.checklist
    @Test
    fun aCancelledDragMovesNothing() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            repeat(5) { moveBy(Offset(0f, 44f)) }
            cancel()
        }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), heard)
        // And it can be dragged again.
        holdAndDrag("checklist-text-c1", 220f)
        assertEquals(listOf("t1:Move(line=c1, to=1)"), heard)
    }

    // @feature:tasks.checklist
    @Test
    fun aDoneLineIsntDragged() {
        show()
        compose.waitForIdle()
        holdAndDrag("checklist-text-c3", -220f)
        assertEquals(emptyList<String>(), heard.filter { "Move" in it })
    }

    // The line being typed in too: by its box and by the empty space beside its words, whose hold selects them
    // (not held here: Robolectric can't draw the magnifier over a held text). It's typed in further.
    // @feature:tasks.checklist
    @Test
    fun theLineBeingTypedInIsDraggedByItsBoxAndBesideItsWords() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.waitForIdle()
        holdAndDrag("checklist-check-c1", 220f)
        holdAndDrag("checklist-text-c1", 220f)
        assertEquals(listOf("t1:Move(line=c1, to=1)", "t1:Move(line=c1, to=1)"), heard)
        assertTrue(focused("checklist-text-c1"))
        // Its ✕ held is still a button.
        holdAndDrag("checklist-remove-c1", 0f)
        assertEquals("t1:Delete(line=c1)", heard.last())
    }

    /** How many menus are over a text ("Select all", Copy …): they're the window's, not the composition's. */
    private class Menus(window: android.view.Window) {
        var open = 0

        init {
            val was = window.callback
            window.callback = object : android.view.Window.Callback by was {
                override fun onActionModeStarted(mode: android.view.ActionMode) = was.onActionModeStarted(mode).also { open++; TextMenu.started(mode) }
                override fun onActionModeFinished(mode: android.view.ActionMode) = was.onActionModeFinished(mode).also { open--; TextMenu.finished(mode) }
            }
        }
    }

    private lateinit var menus: Menus
    private lateinit var view: android.view.View

    private fun showWithMenus(checklist: CardChecklist = on) {
        show(checklist) { content ->
            compose.setContent {
                view = androidx.compose.ui.platform.LocalView.current
                androidx.compose.runtime.remember { Menus((view.context as android.app.Activity).window).also { menus = it } }
                content()
            }
        }
        compose.waitForIdle()
    }

    /** Said above the page, so that the window's own layouts don't say again that there's none. */
    private fun keyboard(px: Int) {
        compose.runOnUiThread {
            val content = (view.context as android.app.Activity).findViewById<android.view.View>(android.R.id.content)
            androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(content) { _, was ->
                androidx.core.view.WindowInsetsCompat.Builder(was)
                    .setInsets(androidx.core.view.WindowInsetsCompat.Type.ime(), androidx.core.graphics.Insets.of(0, 0, 0, px)).build()
            }
            content.requestApplyInsets()
        }
        compose.waitForIdle()
    }

    private fun lift(tag: String) {
        compose.onNodeWithTag(tag).performTouchInput { down(center); advanceEventTime(700); moveBy(Offset(0f, 3f)) }
        compose.waitForIdle()
    }

    private fun letGo(tag: String) {
        compose.onNodeWithTag(tag).performTouchInput { moveBy(Offset(0f, -3f)); up() }
        compose.waitForIdle()
    }

    // The line typed in is out of sight above, a menu over it or not: the lines stay under the finger.
    // @feature:tasks.checklist
    @Test
    fun liftingALineDoesntScrollToTheOneTypedIn() {
        showWithMenus(on.copy(open = (1..40).map { CheckLine("c$it", "Line $it", false) }))
        keyboard(900)
        val first = compose.onNodeWithTag("checklist-text-c1")
        first.performClick()
        for (menu in listOf(false, true)) {
            if (menu) first.performSemanticsAction(SemanticsActions.SetSelection) { it(0, 3, false) }
            compose.waitForIdle()
            compose.onNodeWithTag("checklist-text-c30").performScrollTo()
            val at = { compose.onNodeWithTag("checklist-text-c29").getUnclippedBoundsInRoot().top }
            compose.waitForIdle()
            val was = at()
            lift("checklist-check-c30")
            assertEquals("menu: $menu", was, at())
            letGo("checklist-check-c30")
            assertEquals("menu: $menu, let go", was, at())
            assertEquals(0, menus.open)
            assertTrue(focused("checklist-text-c1"))
        }
    }

    // Closed with Back, the field still has the focus: a line lifted opened the keyboard again.
    // @feature:tasks.checklist
    @Test
    fun liftingALineLeavesAClosedKeyboardClosed() {
        showWithMenus()
        val imm = org.robolectric.Shadows.shadowOf(view.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java))
        fun close() = compose.runOnUiThread {
            val m = view.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            m.hideSoftInputFromWindow(view.windowToken, 0)
        }
        val text = compose.onNodeWithTag("checklist-text-c1")
        text.performClick()
        compose.waitForIdle()
        assertTrue("open as it's typed in", imm.isSoftInputVisible)
        for (menu in listOf(false, true)) {
            if (menu) text.performSemanticsAction(SemanticsActions.SetSelection) { it(0, 3, false) }
            compose.waitForIdle()
            close()
            assertFalse(imm.isSoftInputVisible)
            lift("checklist-check-c2")
            assertFalse("menu: $menu", imm.isSoftInputVisible)
            assertEquals(0, menus.open)
            letGo("checklist-check-c2")
        }
    }

    // The menu over a selected word went along with the dragged line, and stayed after a tap beside the words (7LkRk0aN).
    // The line is typed in all along: the keyboard stays, and nothing is kept or deleted by it.
    // @feature:tasks.checklist
    @Test
    fun theMenuOverALinesTextClosesAsALineLiftsAndWithATapBesideItsWords() {
        showWithMenus()
        keyboard(900)
        val text = compose.onNodeWithTag("checklist-text-c1")
        fun selectAWord() {
            // (As a held word is: with its menu.)
            text.performSemanticsAction(SemanticsActions.SetSelection) { it(0, 3, false) }
            compose.waitForIdle()
            assertEquals("a menu over the selected word", 1, menus.open)
        }
        text.performClick()
        selectAWord()
        compose.onNodeWithTag("checklist-check-c1").performTouchInput { down(center); advanceEventTime(700); moveBy(Offset(0f, 30f)) }
        compose.waitForIdle()
        assertEquals("dragged", 0, menus.open)
        compose.onNodeWithTag("checklist-check-c1").performTouchInput { moveBy(Offset(0f, -30f)); up() }
        compose.waitForIdle()
        assertEquals("dropped", 0, menus.open)
        assertTrue(focused("checklist-text-c1"))
        // Another line is dragged.
        selectAWord()
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { down(center); advanceEventTime(700); moveBy(Offset(0f, 30f)) }
        compose.waitForIdle()
        assertEquals("the other line dragged", 0, menus.open)
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { moveBy(Offset(0f, -30f)); up() }
        compose.waitForIdle()
        selectAWord()
        text.performTouchInput { click(centerRight - Offset(2f, 0f)) }
        compose.waitForIdle()
        assertEquals("tapped beside its words", 0, menus.open)
        assertEquals(TextRange("Oat milk".length), text.fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange])
        assertTrue(focused("checklist-text-c1"))
        assertEquals(emptyList<String>(), heard)
        // Emptied, it's not deleted by that either.
        text.performTextReplacement("")
        compose.waitForIdle()
        holdAndDrag("checklist-check-c1", 0f)
        assertTrue(focused("checklist-text-c1"))
        assertEquals(emptyList<String>(), heard)
    }

    // @feature:tasks.checklist
    @Test
    fun aTapBesideTheWordsOfTheLineBeingTypedInPutsTheCursorAtItsEnd() {
        show()
        compose.waitForIdle()
        val caret = { compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange] }
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { click(Offset(1f, centerY)) }
        compose.waitForIdle()
        assertEquals(TextRange(0), caret())
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { click(centerRight - Offset(2f, 0f)) }
        compose.waitForIdle()
        assertEquals(TextRange("Oat milk".length), caret())
    }

    // Line after line goes without the keyboard closing: the cursor goes up, from the first line to the add field (7LkRk0aN).
    // @feature:tasks.checklist
    @Test
    fun theXPutsTheCursorInTheLineAbove() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.onNodeWithTag("checklist-remove-c2").performClick()
        compose.waitForIdle()
        assertTrue(focused("checklist-text-c1"))
        val above = compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config
        assertEquals(TextRange("Oat milk".length), above[SemanticsProperties.TextSelectionRange])
        compose.onNodeWithTag("checklist-remove-c1").performClick()
        compose.waitForIdle()
        assertTrue(focused("checklist-add"))
        assertEquals(listOf("t1:Delete(line=c2)", "t1:Delete(line=c1)"), heard)
    }

    // @feature:tasks.checklist
    @Test
    fun aTapPutsTheCursorWhereItLanded() {
        show()
        compose.waitForIdle()
        val caret = { compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange] }
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { click(Offset(1f, centerY)) }
        compose.waitForIdle()
        assertTrue(focused("checklist-text-c1"))
        assertEquals(TextRange(0), caret())
        compose.onNodeWithTag("checklist-text-c2").performTouchInput { click(centerRight - Offset(2f, 0f)) }
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { click(centerRight - Offset(2f, 0f)) }
        compose.waitForIdle()
        assertEquals(TextRange("Oat milk".length), caret())
    }

    // The red x is there while a line is typed in. What was typed goes with it: neither kept before nor after (7LkRk0aN).
    // @feature:tasks.checklist
    @Test
    fun theXOfTheLineBeingTypedInDeletesIt() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-remove-c1").assertDoesNotExist()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy milk")
        compose.onNodeWithTag("checklist-remove-c2").assertDoesNotExist()
        compose.onNodeWithTag("checklist-remove-c1").performClick()
        compose.mainClock.advanceTimeBy(TITLE_SAVE_MS + 100)
        compose.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        compose.waitForIdle()
        assertEquals(listOf("t1:Delete(line=c1)"), heard)
        assertFalse(focused("checklist-text-c1"))
    }

    // @feature:tasks.checklist
    @Test
    fun theXOfAnEmptiedLineDeletesItOnce() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c3").performClick()
        compose.onNodeWithTag("checklist-text-c3").performTextReplacement("")
        compose.onNodeWithTag("checklist-remove-c3").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Delete(line=c3)"), heard)
    }

    // A line that's still there, as its delete didn't go through, can be typed in and kept again.
    // @feature:tasks.checklist
    @Test
    fun aLineTheXCouldntDeleteIsAsStoredAndCanBeEdited() {
        show()
        compose.waitForIdle()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Soy")
        compose.onNodeWithTag("checklist-remove-c1").performClick()
        compose.mainClock.advanceTimeBy(3000)
        compose.waitForIdle()
        assertEquals("Oat milk", compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.onNodeWithTag("checklist-text-c1").performTextReplacement("Rice milk")
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals(listOf("t1:Delete(line=c1)", "t1:Edit(line=c1, text=Rice milk)"), heard)
    }

    @Test
    fun screenshotLight() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-checklist-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-checklist-dark.png")
    }

    /** A labelled link, a task's chip and a long address among the open lines, a link in the done one. */
    private val withLinks: CardChecklist
        get() {
            fun line(id: String, text: String, link: String, shows: String, url: String, more: String = "", done: Boolean = false) =
                linked(id, text, """{"from":${text.indexOf(link)},"to":${text.indexOf(link) + link.length},"text":"$shows","url":"$url"$more}""").open.single().copy(done = done)
            val task = "https://app.ensydo.com/t/Tr1pPl4n"
            val far = "https://example.com/maps/a-very-long-path-without-any-break/that-goes-on-and-on"
            return on.copy(
                open = listOf(
                    line("c1", "Compare [the fares](https://x.org/fares) first", "[the fares](https://x.org/fares)", "the fares", "https://x.org/fares"),
                    CheckLine("c2", "Bread", false, emptyList()),
                    line("c4", task, task, task, task, ""","task":"Tr1pPl4n","bare":true,"app":true"""),
                    line("c5", far, far, far, far),
                ),
                done = listOf(line("c3", "Book at [the hotel](https://x.org/hotel)", "[the hotel](https://x.org/hotel)", "the hotel", "https://x.org/hotel", done = true)),
                progress = Progress(1, 5),
            )
        }

    private fun linksPicture(name: String, text: Float = 1f) {
        show(withLinks, text = text, links = opens)
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-checklist-links-$name.png")
    }

    @Test
    fun screenshotLinksLight() = linksPicture("light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotLinksDark() = linksPicture("dark")

    @Test
    fun screenshotLinksLarge() = linksPicture("large-light", text = 1.8f)

    private val long = on.copy(
        open = listOf(CheckLine("c1", "Skadis (behind the desk, or to the left of the window)", false), CheckLine("c2", "Bread", false), CheckLine("c4", "Butter", false)),
    )

    @Test
    fun screenshotTyping() {
        show(long)
        compose.awaitNotes()
        compose.onNodeWithTag("checklist-text-c1").performClick()
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/task-card-checklist-typing-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotLifted() {
        show(long)
        compose.awaitNotes()
        compose.onNodeWithTag("checklist-text-c1").performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, 90f))
        }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/task-card-checklist-lifted-dark.png")
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { up() }
    }

    /** Dragged past the last open line it goes over "Add an item", not under it (7LkRk0aN). */
    @Test
    fun screenshotLiftedPastTheLast() {
        show(long)
        compose.awaitNotes()
        val add = compose.onNodeWithTag("checklist-add").fetchSemanticsNode().boundsInRoot
        val line = compose.onNodeWithTag("checklist-text-c1").fetchSemanticsNode().boundsInRoot
        compose.onNodeWithTag("checklist-text-c1").performTouchInput {
            down(center)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveBy(Offset(0f, add.center.y - line.center.y))
        }
        compose.waitForIdle()
        captureScreenRoboImage("screenshots/task-card-checklist-lifted-past-light.png")
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { up() }
    }

    @Test
    fun screenshotLargeText() {
        show(long, text = 2f)
        compose.awaitNotes()
        captureScreenRoboImage("screenshots/task-card-checklist-large-light.png")
    }

    /** Every box has its whole line's height, none of it another line's; the box's reaches over the card's edge (NpTdkIHp). */
    // @feature:tasks.checklist
    @Test
    fun aBoxHasItsLinesRoom() {
        show()
        lineRoom()
        // Its corners: the first line's lowest, left of the drawn box, and the second's highest.
        compose.onNodeWithTag("checklist-check-c1").performTouchInput { click(Offset(2f, height - 2f)) }
        compose.onNodeWithTag("checklist-check-c2").performTouchInput { click(Offset(2f, 2f)) }
        compose.waitForIdle()
        assertEquals(listOf("t1:Tick(line=c1, done=true)", "t1:Tick(line=c2, done=true)"), heard)
    }

    @Test
    fun aBoxHasItsLinesRoomWithSmallText() {
        show(text = 0.85f)
        lineRoom()
    }

    @Test
    fun aBoxHasItsLinesRoomWithTwiceTheText() {
        show(on.copy(done = emptyList()), text = 2f)
        lineRoom(listOf("c1", "c2"))
    }

    /** The boxes and the red x take a finger. (A box reaches the card's edge, 43 dp from the text.) */
    private fun lineRoom(ids: List<String> = listOf("c1", "c2", "c3")) {
        compose.waitForIdle()
        fun nodes(vararg tags: String) = (tags.toList() + ids.map { "checklist-check-$it" }).map { compose.onNodeWithTag(it).fetchSemanticsNode() }
        assertTapRoom(nodes(), wide = 43f, tall = 36f)
        compose.onNodeWithTag("checklist-text-c2").performClick()
        compose.waitForIdle()
        assertTapRoom(nodes("checklist-remove-c2"), wide = 43f, tall = 36f)
        compose.onNodeWithTag("checklist-add").performClick()
    }

    /** A line as the core's card has it, its links with it. */
    private fun linked(id: String, text: String, vararg links: String) = CardChecklist.parse(
        org.json.JSONObject(
            """{"checklist":[{"id":"$id","text":${org.json.JSONObject.quote(text)},"done":false,"titleLinks":[${links.joinToString(",")}]}],"checklistMode":true,"checklistAllowed":true}""",
        ),
    )

    private val docs = linked("c1", "Read [the docs](https://x.org/docs) today", """{"from":5,"to":35,"text":"the docs","url":"https://x.org/docs"}""")
    private val opened = mutableListOf<String>()
    private val opens = NoteLinkContext(
        tasks = mapOf("Tr1pPl4n" to com.ensydo.nativeapp.notes.LinkedTask("Tr1pPl4n", "t9", "Plan the route", false)),
        openTask = { opened += "task $it" },
        openUrl = { opened += it },
        openApp = { opened += "app $it" },
    )

    private fun says(line: String) = compose.onNodeWithTag("checklist-text-$line").fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    /** The middle of the line's only link, in its text field. */
    private fun linkSpot(line: String): Offset {
        val link = compose.onNodeWithTag("checklist-link", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val field = compose.onNodeWithTag("checklist-text-$line").fetchSemanticsNode().boundsInRoot
        return link.center - field.topLeft
    }

    private fun menu(item: String) {
        compose.onNodeWithTag("link-menu-$item").performClick()
        compose.waitForIdle()
    }

    private fun tapLink(line: String) {
        // (What it was changed to is read off the main thread.)
        compose.waitUntil(5_000) { compose.onAllNodesWithTag("checklist-link", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        val spot = linkSpot(line)
        compose.onNodeWithTag("checklist-text-$line").performTouchInput { click(spot) }
        compose.waitForIdle()
    }

    // As in a title: its words, and a tap on them shows its menu (T31YgrjM); nothing is ticked, typed in or changed.
    // @feature:tasks.checklist-links
    @Test
    fun aTapOnALinkInALineShowsItsMenu() {
        show(docs, links = opens)
        assertEquals("Read the docs today", says("c1"))
        val spot = linkSpot("c1")
        compose.onNodeWithTag("checklist-text-c1").performTouchInput { click(spot) }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        for (item in listOf("open", "copy", "edit", "remove")) compose.onNodeWithTag("link-menu-$item").assertExists()
        menu("open")
        compose.onNodeWithTag("link-menu").assertDoesNotExist()
        assertEquals(listOf("https://x.org/docs"), opened)
        compose.onNodeWithTag("checklist-text-c1").assertIsNotFocused()
        assertEquals(emptyList<String>(), heard)
    }

    // @feature:tasks.checklist-links
    @Test
    fun aLinksMenuChangesAndRemovesItInItsLine() {
        show(docs.copy(open = emptyList(), done = docs.open.map { it.copy(done = true) }), links = opens)
        tapLink("c1")
        menu("edit")
        compose.onNodeWithTag("link-menu-text").performTextReplacement("the guide")
        compose.onNodeWithTag("link-menu-url").performTextReplacement("https://x.org/guide")
        compose.onNodeWithTag("link-menu-save").performClick()
        compose.await { says("c1") == "Read the guide today" }
        tapLink("c1")
        menu("remove")
        compose.await { heard.size == 2 }
        assertEquals(
            listOf("t1:Edit(line=c1, text=Read [the guide](https://x.org/guide) today)", "t1:Edit(line=c1, text=Read the guide today)"),
            heard,
        )
        compose.onNodeWithTag("checklist-text-c1").assertIsNotFocused()
    }

    // Another device changes the line while the menu is open: only the link in it changes, and nothing if it's gone.
    // @feature:tasks.checklist-links
    @Test
    fun aLinksMenuChangesTheLineAsItIsByThen() {
        show(docs, answer = true, links = opens)
        fun arrives(text: String) {
            compose.runOnIdle { shown = docs.copy(open = listOf(CheckLine("c1", text, false))) }
            compose.waitForIdle()
        }
        tapLink("c1")
        arrives("Now read [the docs](https://x.org/docs) twice")
        menu("remove")
        compose.await { heard.isNotEmpty() }
        assertEquals(listOf("t1:Edit(line=c1, text=Now read the docs twice)"), heard)
        arrives("Or [the docs](https://x.org/docs)")
        tapLink("c1")
        arrives("Or nothing")
        menu("remove")
        compose.waitForIdle()
        assertEquals(1, heard.size)
        assertEquals("Or nothing", says("c1"))
    }

    // The core's answers come later than the next change, or only the last of them: a line changed and changed back
    // still shows what another device writes then, even if it's what it said in between.
    // @feature:tasks.checklist-links
    @Test
    fun aLineChangedAndChangedBackShowsTheOtherDevicesText() {
        editsArrive = false
        show(docs, answer = true, links = opens)
        val (a, b) = listOf("the docs", "the guide").map { "Read [$it](https://x.org/docs) today" }
        fun change(to: String) {
            val so = heard.size
            tapLink("c1")
            menu("edit")
            compose.onNodeWithTag("link-menu-text").performTextReplacement(to)
            compose.onNodeWithTag("link-menu-save").performClick()
            compose.await { heard.size > so && says("c1") == "Read $to today" }
        }
        fun arrives(text: String) {
            compose.runOnIdle { shown = docs.copy(open = listOf(CheckLine("c1", text, false))) }
            compose.waitForIdle()
        }
        for (answers in listOf(emptyList(), listOf(b, a))) {
            change("the guide")
            change("the docs")
            answers.forEach(::arrives)
            arrives(b)
            compose.await { says("c1") == "Read the guide today" }
            arrives(a)
            compose.await { says("c1") == "Read the docs today" }
        }
    }

    // An address the core takes for no link would leave the line its Markdown, without a link.
    // @feature:tasks.checklist-links
    @Test
    fun aLinksMenuRefusesAnUnsafeAddress() {
        show(docs, links = opens)
        tapLink("c1")
        menu("edit")
        compose.onNodeWithTag("link-menu-url").performTextReplacement("javascript:alert(1)")
        compose.onNodeWithTag("link-menu-save").performClick()
        // (Looked up off the main thread: a change would have come by then.)
        Thread.sleep(300)
        compose.waitForIdle()
        assertEquals(emptyList<String>(), heard)
        assertEquals("Read the docs today", says("c1"))
        compose.onNodeWithTag("checklist-link", useUnmergedTree = true).assertExists()
    }

    // @feature:tasks.checklist-links
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test
    fun theFocusComesBackToALinkAKeyboardChanged() {
        lateinit var keys: androidx.compose.ui.input.InputModeManager
        show(docs, links = opens) { card ->
            compose.setContent {
                keys = androidx.compose.ui.platform.LocalInputModeManager.current
                card()
            }
        }
        val link = compose.onNodeWithTag("checklist-link", useUnmergedTree = true)
        val box = compose.onNodeWithTag("checklist-check-c1")
        compose.runOnIdle { keys.requestInputMode(androidx.compose.ui.input.InputMode.Keyboard) }
        box.performSemanticsAction(SemanticsActions.RequestFocus)
        box.performKeyInput { pressKey(Key.Tab) }
        link.performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
        menu("edit")
        compose.onNodeWithTag("link-menu-text").performTextReplacement("the guide")
        compose.onNodeWithTag("link-menu-save").performClick()
        fun focused(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes()
            .any { it.config.getOrElseNullable(SemanticsProperties.Focused) { false } == true }
        compose.await { says("c1") == "Read the guide today" && focused("checklist-link") }
        // Its last link removed: to the line's box.
        link.performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
        menu("remove")
        compose.await { heard.size == 2 && focused("checklist-check-c1") }
    }

    // @feature:tasks.checklist-links
    @Test
    fun aTapBesideALinkEditsTheLineAsItsStored() {
        show(docs, links = opens)
        // Before the "t" of "today": shown there, in the stored text after the whole link.
        val text = compose.onNodeWithTag("checklist-text-c1")
        val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        compose.runOnIdle { text.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(layouts) }
        val at = layouts[0].getCursorRect("Read the docs ".length).center
        val pad = linkSpot("c1").y - layouts[0].getBoundingBox(6).center.y
        text.performTouchInput { click(Offset(at.x + 1f, at.y + pad)) }
        compose.waitForIdle()
        text.assertIsFocused()
        assertEquals(emptyList<String>(), opened)
        assertEquals("Read [the docs](https://x.org/docs) today", says("c1"))
        assertEquals(TextRange("Read [the docs](https://x.org/docs) ".length), text.fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange])
        compose.onNodeWithTag("checklist-link", useUnmergedTree = true).assertDoesNotExist()
        // Left untouched: nothing is written, and its link shows again.
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        assertEquals("Read the docs today", says("c1"))
        assertEquals(emptyList<String>(), heard)
    }

    // @feature:tasks.checklist-links
    @Test
    fun holdingALinkDragsItsLine() {
        val two = docs.copy(open = docs.open + CheckLine("c2", "Bread", false, emptyList()))
        show(two, links = opens)
        val spot = linkSpot("c1")
        compose.onNodeWithTag("checklist-text-c1").performTouchInput {
            down(spot)
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            repeat(6) { moveBy(Offset(0f, 10.dp.toPx())) }
            up()
        }
        compose.waitForIdle()
        assertEquals(emptyList<String>(), opened)
        assertEquals(listOf("t1:Move(line=c1, to=1)"), heard)
    }

    // @feature:tasks.checklist-links
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    @Test
    fun talkBackAndAKeyboardReachALinkOnItsOwn() {
        lateinit var keys: androidx.compose.ui.input.InputModeManager
        show(docs, links = opens) { card ->
            compose.setContent {
                keys = androidx.compose.ui.platform.LocalInputModeManager.current
                card()
            }
        }
        val link = compose.onNodeWithTag("checklist-link", useUnmergedTree = true)
        assertEquals(listOf("the docs"), link.fetchSemanticsNode().config[SemanticsProperties.ContentDescription])
        link.performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        menu("open")
        // Tab comes to it from the box, before the text.
        compose.runOnIdle { keys.requestInputMode(androidx.compose.ui.input.InputMode.Keyboard) }
        compose.onNodeWithTag("checklist-check-c1").performSemanticsAction(SemanticsActions.RequestFocus)
        compose.onNodeWithTag("checklist-check-c1").assertIsFocused()
        compose.onNodeWithTag("checklist-check-c1").performKeyInput { pressKey(Key.Tab) }
        link.assertIsFocused()
        link.performKeyInput { pressKey(Key.Enter) }
        compose.waitForIdle()
        menu("open")
        assertEquals(listOf("https://x.org/docs", "https://x.org/docs"), opened)
        link.assertIsFocused()
        link.performKeyInput { pressKey(Key.Tab) }
        compose.onNodeWithTag("checklist-text-c1").assertIsFocused()
        assertEquals(emptyList<String>(), heard)
    }

    // A link to a task is its chip, whose menu opens the task, as a title's.
    // @feature:tasks.checklist-links
    @Test
    fun aLinkToATaskInALineIsItsChip() {
        val url = "https://app.ensydo.com/t/Tr1pPl4n"
        show(linked("c1", url, """{"from":0,"to":${url.length},"text":"$url","url":"$url","task":"Tr1pPl4n","bare":true,"app":true}"""), links = opens)
        assertEquals("▢\u2009Plan the route", says("c1").trim())
        val link = compose.onNodeWithTag("checklist-link", useUnmergedTree = true)
        assertEquals(listOf("Plan the route"), link.fetchSemanticsNode().config[SemanticsProperties.ContentDescription])
        // It's all of the line: beside it, the line is edited.
        val box = compose.onNodeWithTag("checklist-item").fetchSemanticsNode().size
        compose.onNodeWithTag("checklist-item").performTouchInput { click(Offset(box.width - 10.dp.toPx(), centerY)) }
        compose.onNodeWithTag("checklist-text-c1").assertIsFocused()
        assertEquals(url, says("c1"))
        assertEquals(emptyList<String>(), opened)
        compose.onNodeWithTag("checklist-add").performClick()
        compose.waitForIdle()
        // The card closes, then the task opens.
        tapLink("c1")
        menu("open")
        compose.await { opened.isNotEmpty() }
        assertEquals(listOf("task t9"), opened)
        assertEquals(emptyList<String>(), heard)
    }

    // A new task's lines aren't the core's yet: their links are read here, as the title's. A long one wraps in the card.
    // @feature:tasks.checklist-links
    @Test
    fun aLineNotReadByTheCoreYetShowsItsLinkWithinTheCard() {
        val long = "https://x.org/" + "a".repeat(120)
        show(on.copy(open = listOf(CheckLine("c1", long, false)), done = emptyList()), links = opens)
        compose.await { compose.onAllNodesWithTag("checklist-link", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        val item = compose.onNodeWithTag("checklist-item").fetchSemanticsNode().boundsInRoot
        val link = compose.onNodeWithTag("checklist-link", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("$link in $item", link.left >= item.left && link.right <= item.right && link.height > 2 * 17 * 3)
    }
}
