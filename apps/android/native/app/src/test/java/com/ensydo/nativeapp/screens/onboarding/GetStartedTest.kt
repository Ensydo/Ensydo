package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Get started atop the Inbox and Today: the core's model, the card, the row and its steps. */
class GetStartedTest : NotesComposeTest() {
    private val json = """
        {"screen":"start","steps":[{"id":"task","state":"done"},{"id":"reminders","state":"open"},{"id":"date","state":"skipped"}],
         "done":2,"open":1,"hidden":false,"begun":true,"shown":true,"card":"reminders","netDue":false,
         "fresh":["task"],"blocked":false,"dateTask":null}
    """.trimIndent()
    private val model = StartModel.parse(JSONObject(json))
    private val taps = mutableListOf<String>()
    private val actions = StepActions(
        go = { taps += "go:$it" },
        skip = { taps += "skip:$it" },
        fold = { taps += "fold" },
        toggle = { taps += "toggle" },
        hide = { taps += "hide" },
        later = { taps += "later" },
        onlyHere = { taps += "onlyHere" },
    )

    // @feature:onboarding.get-started
    @Test
    fun parsesTheCoresModel() {
        assertEquals(listOf("task", "reminders", "date"), model.steps.map { it.id })
        assertEquals(3, model.total)
        assertEquals("reminders", model.card)
        assertEquals(listOf("task"), model.fresh)
        assertNull(model.dateTask)
        assertTrue(model.steps[2].checked)
        assertFalse(model.steps[1].checked)
    }

    // @feature:onboarding.get-started
    @Test
    fun theCardShowsTheNextStepWithItsButtonsAndFolds() {
        rule.setContent { EnsydoTheme { GetStartedView(model, folded = false, expanded = false, actions = actions) } }
        rule.onNodeWithTag("start-card").assertExists()
        rule.onNodeWithTag("start-step-reminders").assertExists()
        rule.onNodeWithTag("start-go").performClick()
        rule.onNodeWithTag("start-skip").performClick()
        rule.onNodeWithTag("start-fold").performClick()
        assertEquals(listOf("go:reminders", "skip:reminders", "fold"), taps)
    }

    // @feature:onboarding.get-started
    @Test
    fun theRowOpensToEveryStepWithHideAtItsEnd() {
        rule.setContent { EnsydoTheme { GetStartedView(model, folded = true, expanded = true, actions = actions) } }
        rule.onNodeWithTag("start-row").assertExists()
        for (id in listOf("task", "reminders", "date")) rule.onNodeWithTag("start-step-$id").assertExists()
        rule.onNodeWithTag("start-toggle").performClick()
        rule.onNodeWithTag("start-hide").performClick()
        assertEquals(listOf("toggle", "hide"), taps)
    }

    // @feature:onboarding.get-started
    @Test
    fun theImportStepSaysWhatItDoesAndOpensImport() {
        val m = StartModel.parse(JSONObject(json.replace("\"card\":\"reminders\"", "\"card\":\"import\"").replace("{\"id\":\"date\",\"state\":\"skipped\"}", "{\"id\":\"import\",\"state\":\"open\"}")))
        rule.setContent { EnsydoTheme { GetStartedView(m, folded = false, expanded = false, actions = actions) } }
        rule.onNodeWithTag("start-step-import").assertExists()
        rule.onNodeWithText("Bring your tasks along").assertExists()
        rule.onNodeWithTag("start-go").assertTextContains("Import").performClick()
        assertEquals(listOf("go:import"), taps)
    }

    /** A local profile's steps, [card] the one on the card. */
    private fun local(card: String) = StartModel(
        steps = listOf(StartStep("task", "done"), StartStep("devices", "open"), StartStep("backup", "open")),
        done = 1, open = 2, hidden = false, begun = true, shown = true, card = card, fresh = emptyList(), dateTask = null,
    )

    // @feature:onboarding.get-started
    @Test
    fun theBackupCardTurnsBackupsOnOrComesBackLater() {
        rule.setContent { EnsydoTheme { GetStartedView(local("backup"), folded = false, expanded = false, actions = actions) } }
        rule.onNodeWithText("Keep your tasks safe").assertExists()
        rule.onNodeWithTag("start-go").assertTextContains("Turn on backups").performClick()
        rule.onNodeWithTag("start-later").assertTextContains("Later").performClick()
        rule.onNodeWithTag("start-skip").assertDoesNotExist()
        assertEquals(listOf("go:backup", "later"), taps)
    }

    // @feature:onboarding.get-started
    @Test
    fun theOtherDevicesCardStartsSyncingOrStaysOnThisDevice() {
        rule.setContent { EnsydoTheme { GetStartedView(local("devices"), folded = false, expanded = false, actions = actions) } }
        rule.onNodeWithText("Use Ensydo on your computer too?").assertExists()
        rule.onNodeWithTag("start-go").assertTextContains("Sync my devices").performClick()
        rule.onNodeWithTag("start-only-here").assertTextContains("Just this device").performClick()
        assertEquals(listOf("go:devices", "onlyHere"), taps)
    }

    // @feature:onboarding.get-started
    @Test
    fun inTheOpenedListTheBackupStepOnlyWaitsWithItsButton() {
        rule.setContent { EnsydoTheme { GetStartedView(local("backup"), folded = true, expanded = true, actions = actions) } }
        rule.onNodeWithTag("start-later").assertDoesNotExist()
        rule.onNodeWithTag("start-skip").assertDoesNotExist()
        rule.onNodeWithText("Turn on backups").performClick()
        assertEquals(listOf("go:backup"), taps)
    }
}
