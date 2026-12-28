package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.ensydo.nativeapp.movein.withOldRest
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LanguageChoice
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings › Language & region's formats (synced, to the core) and Your data's Export and Delete everything. */
class SettingsGeneralComposeTest : NotesComposeTest() {
    private val sent = mutableListOf<Pair<String, Any>>()
    private var deleted = 0
    private var exported = 0

    private fun show(synced: SettingsModel? = SettingsModel(), page: String = "general") {
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    synced,
                    remember { Chrome() },
                    {},
                    { k, v -> sent += k to v },
                    language = LanguageChoice.System,
                    page = page,
                    onDeleteLocal = { deleted++ },
                    onExport = { exported++ },
                )
            }
        }
    }

    private fun scrollTo(tag: String) {
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(tag))
    }

    private fun pick(row: String, choice: String) {
        scrollTo(row)
        rule.onNodeWithTag(row).performClick()
        rule.onNodeWithTag("$row-$choice").performClick()
        rule.waitForIdle()
        assertEquals(0, count("$row-dialog"))
    }

    // @feature:settings.formats
    @Test
    fun theFormatsGoToTheCore() {
        show(SettingsModel(timeFormat = "24", dateFormat = "auto", weekStart = "sun"))
        scrollTo("settings-week-start")
        rule.onNodeWithTag("settings-time-format-value", useUnmergedTree = true).assertTextEquals("24-hour")
        rule.onNodeWithTag("settings-date-format-value", useUnmergedTree = true).assertTextEquals("Automatic")
        rule.onNodeWithTag("settings-week-start-value", useUnmergedTree = true).assertTextEquals("Sunday")
        // The web's choices, in its order; Automatic says what it means here.
        rule.onNodeWithTag("settings-date-format").performClick()
        rule.onNodeWithTag("settings-date-format-dmy").assertTextEquals("15.10.2026")
        rule.onNodeWithTag("settings-date-format-mdy").assertTextEquals("10/15/2026")
        rule.onNodeWithTag("settings-date-format-ymd").assertTextEquals("2026-10-15")
        rule.onNodeWithTag("settings-date-format-ymd").performClick()
        rule.waitForIdle()
        assertEquals(0, count("settings-date-format-dialog"))
        rule.onNodeWithTag("settings-week-start").performClick()
        // (Robolectric's region: the US, whose weeks start on Sunday.)
        rule.onNodeWithTag("settings-week-start-auto").assertTextEquals("Automatic (Sunday)")
        rule.onNodeWithTag("settings-week-start-mon").performClick()
        rule.waitForIdle()
        pick("settings-time-format", "12")
        pick("settings-time-format", "auto")
        assertEquals(listOf<Pair<String, Any>>("dateFormat" to "ymd", "weekStart" to "mon", "timeFormat" to "12", "timeFormat" to "auto"), sent)
    }

    /** TalkBack hears a choice as one of several, chosen or not, and the sheet by its title (HSqwpl8L). */
    // @feature:settings.formats
    @Test
    fun theChoicesAreRadioButtons() {
        show(SettingsModel(timeFormat = "24"))
        scrollTo("settings-time-format")
        rule.onNodeWithTag("settings-time-format").performClick()
        val radio = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton)
        rule.onNodeWithTag("settings-time-format-24").assert(radio).assertIsSelected()
        rule.onNodeWithTag("settings-time-format-12").assert(radio).assertIsNotSelected()
        rule.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, "Time format")).assertExists()
    }

    // @feature:settings.formats
    @Test
    fun noFormatsBeforeTheCoreHasPublished() {
        show(synced = null)
        rule.onNodeWithTag("settings-language").assertExists()
        assertEquals(0, count("settings-time-format"))
    }

    // @feature:settings.formats
    @Test
    @Config(qualifiers = "de")
    fun inGerman() {
        show(SettingsModel(timeFormat = "12"))
        scrollTo("settings-time-format")
        rule.onNodeWithTag("settings-time-format-value", useUnmergedTree = true).assertTextEquals("12 Stunden")
    }

    // @feature:backup.export-json
    @Test
    fun exportSendsTheCoresExportAll() {
        show(page = "data")
        scrollTo("settings-export-button")
        rule.onNodeWithTag("settings-export").assertExists()
        rule.onNode(hasTestTag("settings-export-button") and inSight).performClick()
        rule.waitForIdle()
        assertEquals(1, exported)
        assertEquals(0, deleted)
    }

    // @feature:settings.local-delete
    @Test
    fun deletingEverythingAsksFirst() {
        show(page = "data")
        scrollTo("settings-local-delete-button")
        rule.onNodeWithTag("settings-local-delete-button").performClick()
        rule.onNodeWithTag("settings-local-delete-dialog").assertExists()
        rule.onNodeWithTag("settings-local-delete-cancel").performClick()
        rule.waitForIdle()
        assertEquals(0, count("settings-local-delete-dialog"))
        assertEquals(0, deleted)
        rule.onNodeWithTag("settings-local-delete-button").performClick()
        rule.onNodeWithTag("settings-local-delete-confirm").performClick()
        rule.waitForIdle()
        assertEquals(1, deleted)
        assertEquals(0, count("settings-local-delete-dialog"))
    }

    // What the update couldn't move is deleted with the rest: the question says so.
    // @feature:app.move-in
    @Test
    fun deletingEverythingSaysWhatOnlyTheOldDataHas() = withOldRest(3) {
        show(page = "data")
        scrollTo("settings-local-delete-button")
        rule.onNodeWithTag("settings-local-delete-button").performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(hasText(it, substring = true)).fetchSemanticsNodes().isNotEmpty() }
    }
}
