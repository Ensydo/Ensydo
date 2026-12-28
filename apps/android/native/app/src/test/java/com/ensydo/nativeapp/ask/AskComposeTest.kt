package com.ensydo.nativeapp.ask

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.settings.AskModelGroup
import com.ensydo.nativeapp.screens.settings.AskSentGroup
import com.ensydo.nativeapp.ui.CardOrigin
import com.ensydo.nativeapp.ui.CardRequest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Suggest steps under a task, and Ask's settings, as they show what [Ask] holds. */
class AskComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<JSONObject>()
    private val added = mutableListOf<String>()

    @Before
    fun attach() {
        Ask.attach { sent += it(); true }
        said("""{"call":"askSetup","choice":null,"key":false}""")
    }

    @After
    fun detach() = Ask.detach()

    private fun said(call: String) = Ask.note(AskNote.parse(JSONObject(call), false)!!)

    private fun answered(outcome: String) {
        val call = sent.last { it.has("call") }.getInt("call")
        rule.runOnIdle { said("""{"call":"ask","asked":$call,"outcome":$outcome}""") }
        rule.waitForIdle()
    }

    private fun drafts() {
        rule.setContent { EnsydoTheme { StepDrafts("t", Ask.drafts["t"], { added += it }) } }
        rule.runOnIdle { Ask.suggest("t") }
        rule.waitForIdle()
    }

    private fun settings() = rule.setContent {
        EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { AskModelGroup(); AskSentGroup() } }
    }

    private fun tap(tag: String) {
        rule.onNodeWithTag(tag).performClick()
        rule.waitForIdle()
    }

    // @feature:ask.model-settings
    @Test
    fun theTaskIsBackInItsListAfterItsSettings() {
        val task = TaskRow(id = "t", title = "Call the dentist", done = false)
        val ui = Chrome()
        val nav = Nav()
        rule.setContent {}
        // Its card is out, so its row is hidden.
        ui.card = CardRequest(task, CardOrigin.None)
        ui.cardTaskId = "t"
        Ask.suggest("t")
        answered("""{"outcome":"noModel"}""")
        assertTrue(Ask.needsSetup)
        openAskSettings(ui, nav)
        assertEquals(null, ui.card)
        assertEquals("the row is hidden", null, ui.cardTaskId)
        assertEquals(false, Ask.needsSetup)
        assertEquals(Route.SettingsPage("ai"), nav.current)
    }

    // @feature:tasks.suggest-steps
    @Test
    fun stepsAreAddedOnlyOnceKept() {
        drafts()
        assertEquals(1, count("steps-busy"))
        answered("""{"outcome":"steps","steps":["Book","Pack","Go"]}""")
        assertEquals(3, count("step-draft"))
        assertEquals(emptyList<String>(), added)
        rule.onAllNodesWithTag("step-keep")[1].performClick()
        rule.waitForIdle()
        assertEquals(listOf("Pack"), added)
        rule.onAllNodesWithTag("step-drop")[0].performClick()
        rule.waitForIdle()
        tap("steps-add-all")
        assertEquals(listOf("Pack", "Go"), added)
        assertEquals(0, count("step-drafts"))
    }

    // @feature:ask.consent
    @Test
    fun theQuestionNamesThePlaceAndTheSharedLists() {
        drafts()
        answered("""{"outcome":"needsConsent","provider":"mistral","base":"https://api.mistral.ai/v1","host":"api.mistral.ai","home":null,"shared":[{"id":"l1","name":"Trip"},{"id":"l2","name":"Flat"}]}""")
        rule.onNodeWithText("api.mistral.ai", substring = true).assertExists()
        rule.onNodeWithText("Trip, Flat", substring = true).assertExists()
        val before = sent.size
        tap("ask-consent-cancel")
        assertEquals(before, sent.size)
        assertEquals(0, count("ask-consent"))
    }

    // @feature:ask.consent
    @Test
    fun aModelOnThisDeviceIsSaidToBeHere() {
        drafts()
        answered("""{"outcome":"needsConsent","provider":"ollama","base":"http://localhost:11434/v1","host":"localhost:11434","home":"this","shared":[]}""")
        rule.onNodeWithText("on this device", substring = true).assertExists()
        assertEquals(0, count("ask-consent-shared"))
        tap("ask-consent-send")
        assertEquals(listOf("agree", "steps"), sent.takeLast(2).map { it.getString("event") })
    }

    // @feature:ask.consent
    @Test
    fun aServerElsewhereIsNotCalledTheOwnNetwork() {
        drafts()
        answered("""{"outcome":"needsConsent","provider":"ollama","base":"https://models.example.com/v1","host":"models.example.com","home":"elsewhere","shared":[]}""")
        rule.onNodeWithText("Ollama at models.example.com.", substring = true).assertExists()
        rule.onNodeWithText("your network", substring = true).assertDoesNotExist()
    }

    // @feature:tasks.suggest-steps
    @Test
    fun aFailureSaysWhyAndCanBeTriedAgainOrLeft() {
        drafts()
        answered("""{"outcome":"failed","kind":"answer","message":null}""")
        assertEquals(1, count("steps-error"))
        tap("steps-retry")
        assertEquals(1, count("steps-busy"))
        answered("""{"outcome":"failed","kind":"server","message":"overloaded"}""")
        rule.onNodeWithText("overloaded", substring = true).assertExists()
        tap("steps-discard")
        assertEquals(0, count("step-drafts"))
    }

    // @feature:ask.model-settings
    @Test
    fun aProvidersKeyIsNeededToSaveAndNeverShown() {
        settings()
        assertEquals(0, count("ai-save"))
        rule.runOnIdle { Ask.pick(AskProvider.Anthropic) }
        rule.waitForIdle()
        assertEquals(0, count("ai-address"))
        // Without one the core refuses: it alone knows whether one is kept for this place.
        rule.onNodeWithTag("ai-save").performScrollTo()
        tap("ai-save")
        assertEquals("kept", sent.last().getJSONObject("key").getString("kind"))
        rule.runOnIdle { said("""{"call":"askSetup","choice":null,"key":false,"problem":"key"}""") }
        rule.onNodeWithText("Enter the API key first.").assertExists()
        rule.onNodeWithTag("ai-key").performScrollTo().performTextInput("secret-key")
        rule.waitForIdle()
        val field = rule.onNodeWithTag("ai-key").fetchSemanticsNode().config
        assertEquals("•".repeat(10), field[SemanticsProperties.EditableText].text)
        assertTrue(SemanticsProperties.Password in field)
        rule.onNodeWithTag("ai-save").performScrollTo().assertIsEnabled()
        tap("ai-save")
        assertEquals("choose", sent.last().getString("event"))
        rule.runOnIdle { said("""{"call":"askSetup","choice":{"provider":"anthropic","base":"https://api.anthropic.com","model":"claude-opus-5-5"},"key":true}""") }
        rule.waitForIdle()
        assertEquals(1, count("ai-status"))
        rule.onNodeWithTag("ai-remove").performScrollTo()
        tap("ai-remove")
        assertEquals("remove", sent.last().getString("event"))
    }

    // @feature:ask.sent-log
    @Test
    fun whatWasSentIsListedAFewAtATimeAndCleared() {
        settings()
        assertEquals("nothing is said before the core has", 0, count("ai-sent-none"))
        rule.runOnIdle { Ask.note(AskNote.Sent(emptyList(), failed = true)) }
        await { count("ai-sent-unread") == 1 }
        rule.onNodeWithTag("ai-sent-clear").performScrollTo()
        tap("ai-sent-clear")
        assertEquals("clearSent", sent.last().getString("event"))
        rule.runOnIdle { said("""{"call":"askSent","entries":[]}""") }
        await { count("ai-sent-none") == 1 }
        val entries = (1..25).joinToString(",") { """{"slot":$it,"at":${1_700_000_000_000 + it},"provider":"mistral","base":"https://api.mistral.ai/v1","model":"m$it"}""" }
        rule.runOnIdle { said("""{"call":"askSent","entries":[$entries]}""") }
        rule.waitForIdle()
        assertEquals(20, count("ai-sent-entry"))
        rule.onNodeWithTag("ai-sent-more").performScrollTo()
        tap("ai-sent-more")
        assertEquals(25, count("ai-sent-entry"))
        rule.onAllNodesWithTag("ai-sent-entry")[0].performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals("sentRequest", sent.last().getString("event"))
        rule.runOnIdle { said("""{"call":"askRequest","slot":1,"at":1700000000001,"prompt":{"system":"Be brief","user":"Trip to Rome"}}""") }
        await { count("ai-sent-request") == 1 }
        rule.onNodeWithText("Trip to Rome", substring = true).assertExists()
        rule.runOnIdle { Ask.clearSent() }
        rule.runOnIdle { said("""{"call":"askSent","entries":[]}""") }
        await { count("ai-sent-none") == 1 }
        assertEquals(0, count("ai-sent-entry"))
    }

    private val opened = mutableListOf<String>()

    private fun sheet() {
        rule.setContent { EnsydoTheme { Column { AskBody(onSetup = { opened += "setup" }, onOpen = { opened += it }) } } }
        rule.waitForIdle()
    }

    private fun picked() = rule.runOnIdle { said("""{"call":"askSetup","choice":{"provider":"ollama","base":"http://127.0.0.1:1/v1","model":"m"},"key":false}""") }

    private fun ask(question: String) {
        rule.onNodeWithTag("ask-input").performTextInput(question)
        tap("ask-send")
    }

    // Left open it covered the suggested tasks and their button.
    // @feature:ask.ask
    @Test
    fun theKeyboardGoesOnceTheQuestionIsSent() {
        var hidden = 0
        val keyboard = object : SoftwareKeyboardController {
            override fun show() = Unit
            override fun hide() { hidden++ }
        }
        rule.setContent {
            CompositionLocalProvider(LocalSoftwareKeyboardController provides keyboard) {
                EnsydoTheme { Column { AskBody(onSetup = {}, onOpen = {}) } }
            }
        }
        picked()
        rule.onNodeWithTag("ask-input").performTextInput("What's due?")
        rule.waitForIdle()
        assertEquals(0, hidden)
        tap("ask-send")
        assertEquals(1, hidden)
    }

    // @feature:ask.ask
    @Test
    fun aQuestionIsAnsweredInPlainTextWithItsTasks() {
        sheet()
        // No model: the way to one, no field.
        assertEquals(0, count("ask-input"))
        tap("ask-setup-open")
        picked()
        ask("What's due?")
        assertEquals(1, count("ask-busy"))
        answered("""{"outcome":"answer","text":"**Two** [things](https://example.com)","tasks":[{"id":"t1","title":"Move","list":"Home"}],"make":[]}""")
        rule.onNodeWithTag("ask-answer").assertTextEquals("**Two** [things](https://example.com)")
        tap("ask-task")
        assertEquals(listOf("setup", "t1"), opened)
        assertEquals(0, count("ask-make-add"))
    }

    // @feature:ask.make-tasks
    @Test
    fun aSuggestedTaskShowsItsListAndNoteAndIsMadeOnlyOnceTicked() {
        sheet()
        picked()
        ask("Plan the move")
        val note = "A long note. ".repeat(40).trim()
        answered("""{"outcome":"answer","text":"","tasks":[],"make":[{"title":"Boxes","list":{"id":"l1","name":"Trip","shared":true},"date":null,"note":"$note"},{"title":"Van","list":null,"date":null,"note":null}]}""")
        rule.onAllNodesWithTag("ask-make")[0].assertIsOff()
        rule.onAllNodesWithTag("ask-make")[1].assertIsOff()
        rule.onNodeWithTag("ask-make-add").assertIsNotEnabled()
        rule.onAllNodesWithTag("ask-make-place", useUnmergedTree = true)[0].assertTextEquals("Trip · shared list")
        rule.onAllNodesWithTag("ask-make-place", useUnmergedTree = true)[1].assertTextEquals("Inbox")
        val lines = mutableListOf<TextLayoutResult>()
        rule.onNodeWithTag("ask-make-note", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(lines)
        assertFalse("the note is cut", lines.single().hasVisualOverflow)
        rule.onAllNodesWithTag("ask-make")[0].performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("ask-make-add").performScrollTo()
        tap("ask-make-add")
        assertEquals("make", sent.last().getString("event"))
        answered("""{"outcome":"made","ids":["n1"]}""")
        assertEquals(1, count("ask-made"))
        rule.onAllNodesWithTag("ask-make")[0].assertIsOn().assertIsNotEnabled()
    }

    // @feature:ask.changes
    @Test
    fun changesShowBeforeAndAfterWithWhoSeesThemAndAreUndone() {
        sheet()
        picked()
        ask("Sort out the move")
        val long = "A title that goes on. ".repeat(20).trim()
        val fields = """{"before":{"field":"title","value":"Van"},"after":{"field":"title","value":"$long"},"on":true,"why":null,"along":0},
            {"before":{"field":"priority","value":0},"after":{"field":"priority","value":3},"on":true,"why":null,"along":0},
            {"before":{"field":"start","value":null},"after":{"field":"start","value":{"date":"2031-01-04","time":null}},"on":true,"why":"series","along":0},
            {"before":{"field":"list","value":{"id":"l0","name":"Home","shared":false}},"after":{"field":"list","value":{"id":"l1","name":"Trip","shared":true}},"on":false,"why":"sharing","along":0}"""
        val task = """{"id":"t1","title":"Van","list":{"id":"l0","name":"Home","shared":true},"people":["Kim","Ali"],"fields":[$fields],"left":[{"field":"done","why":"repeats"}]}"""
        answered("""{"outcome":"answer","text":"","tasks":[],"make":[],"change":[$task],"more":3}""")
        rule.onNodeWithTag("ask-change-shared", useUnmergedTree = true).assertTextEquals("Shared with Kim, Ali")
        val words = rule.onAllNodesWithTag("ask-change-words", useUnmergedTree = true)
        words[0].assertTextEquals("Title: Van → $long")
        words[1].assertTextEquals("Priority: No priority → High")
        words[3].assertTextEquals("List: Home → Trip · shared list")
        val lines = mutableListOf<TextLayoutResult>()
        words[0].fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(lines)
        assertFalse("the new title is cut", lines.single().hasVisualOverflow)
        rule.onNodeWithTag("ask-change-left", useUnmergedTree = true).assertTextEquals("Done: Repeats: check it off yourself")
        rule.onNodeWithText("3 more", substring = true).assertExists()
        val rows = rule.onAllNodesWithTag("ask-change-field")
        rows[0].assertIsOn()
        rows[3].assertIsOff()
        rows[0].performScrollTo().performClick()
        rows[0].assertIsOff()
        rule.onNodeWithTag("ask-changes-apply").performScrollTo()
        tap("ask-changes-apply")
        assertEquals(2, sent.last().getJSONArray("tasks").getJSONObject(0).getJSONArray("fields").length())
        answered("""{"outcome":"changed","ids":["t1"],"left":0}""")
        assertEquals(1, count("ask-changes-applied"))
        assertEquals(0, count("ask-changes-apply"))
        rows[1].assertIsOn().assertIsNotEnabled()

        val back = """{"id":"t1","title":"Van","list":null,"people":[],"fields":[{"before":{"field":"priority","value":3},"after":{"field":"priority","value":0},"on":true,"why":null,"along":0}],"left":[]}"""
        answered("""{"outcome":"last","at":1700000000000,"tasks":[$back]}""")
        rule.onNodeWithTag("ask-undo-last").performScrollTo()
        tap("ask-undo-last")
        assertEquals(1, count("ask-undo"))
        answered("""{"outcome":"last","at":1700000000000,"tasks":[$back]}""")
        rule.onNodeWithText("Priority: High → No priority", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("ask-undo-apply").performScrollTo()
        tap("ask-undo-apply")
        assertEquals("undoChange", sent.last().getString("event"))
        answered("""{"outcome":"undone","ids":["t1"],"left":0}""")
        assertEquals(1, count("ask-undone"))
        assertEquals(0, count("ask-undo"))
    }

    // @feature:ask.changes
    @Test
    fun withNothingLeftToUndoItSaysSo() {
        sheet()
        picked()
        rule.runOnIdle { Ask.talk.loadLast() }
        answered("""{"outcome":"last","at":1700000000000,"tasks":[{"id":"t1","title":"Van","list":null,"people":[],"fields":[],"left":[]}]}""")
        tap("ask-undo-last")
        assertEquals(1, count("ask-undo-nothing"))
        assertEquals(0, count("ask-undo-apply"))
        tap("ask-undo-cancel")
        assertEquals(0, count("ask-undo"))
    }
}
