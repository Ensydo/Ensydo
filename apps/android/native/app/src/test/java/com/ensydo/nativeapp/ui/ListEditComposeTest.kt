package com.ensydo.nativeapp.ui

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.BrowseTemplate
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** New list and Edit list's sheet: what Create and Save hand on. */
class ListEditComposeTest : NotesComposeTest() {
    private val saved = mutableListOf<Pair<String, Boolean>>()
    private val looks = mutableListOf<Pair<String?, String?>>()
    private val changed = mutableListOf<Pair<Boolean, Boolean>>()
    private val templated = mutableListOf<String?>()

    private fun show(name: String?, color: String? = null, icon: String? = null, templates: List<BrowseTemplate> = emptyList()) {
        rule.setContent {
            EnsydoTheme {
                ListEditBody(name, color, icon, FakeColorPicker, templates = templates) { n, board, c, i, t ->
                    saved += n to board
                    looks += c?.value to i?.value
                    changed += (c != null) to (i != null)
                    templated += t
                }
            }
        }
    }

    // @feature:lists.create
    @Test
    fun newListTakesItsNameAndBoard() {
        show(null)
        rule.onNodeWithTag("list-name").performTextInput("Groceries")
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf("Groceries" to true), saved)
    }

    /** New list's Template: picking one takes its icon and colour (none chosen yet), Create hands it on. */
    // @feature:tasks.templates
    @Test
    fun aNewListFromATemplateTakesItsLooks() {
        val packing = BrowseTemplate("tp", "Packing", "emoji:🧳", "teal")
        show(null, color = "red", icon = null, templates = listOf(packing))
        rule.onNodeWithTag("list-template").performClick()
        rule.onNodeWithTag("list-template-tp").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("tp"), templated)
        assertEquals(listOf<Pair<String?, String?>>("teal" to "emoji:🧳"), looks)
    }

    // @feature:tasks.templates
    @Test
    fun noTemplatesNoPickAndEditHasNone() {
        show(null)
        assertEquals(0, count("list-template"))
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>(null), templated)
    }

    // @feature:tasks.templates
    @Test
    fun editingAListOffersNoTemplate() {
        show("Work", templates = listOf(BrowseTemplate("tp", "Packing", null, null)))
        assertEquals(0, count("list-template"))
    }

    // @feature:lists.edit
    @Test
    fun editStartsFromTheNameAndHasNoKind() {
        show("Work")
        rule.onNodeWithTag("list-name").performTextInput("Home ")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf("Home Work" to false), saved)
        assertEquals(0, count("list-kind-board"))
    }

    // @feature:lists.create
    @Test
    fun aNewListStartsWithTheColourItWasGiven() {
        show(null, color = "teal")
        rule.onNodeWithTag("list-save").performClick()
        // Unchanged: the shell sends the core's fresh colour
        assertEquals(listOf(false to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun theTileOpensIconAndColourAndSaveTakesWhatWasPicked() {
        show("Work", color = "red", icon = "lucide:house")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-swatches").assertExists()
        rule.onNodeWithTag("color-sage").performClick()
        rule.onNodeWithTag("icon-reset").performClick()
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>("sage" to null), looks)
        assertEquals(listOf(true to true), changed)
    }

    // @feature:lists.edit
    @Test
    fun aRenameAloneLeavesTheLooksAsTheyAre() {
        show("Work")
        rule.onNodeWithTag("list-name").performTextInput("Home ")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf(false to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun noColourTakesItAway() {
        show("Work", color = "red")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-none").performClick()
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>(null to null), looks)
        assertEquals(listOf(true to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun aCustomHueIsSavedAsTheCoreWroteIt() {
        show("Work", color = "red")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-custom").performClick()
        rule.onNodeWithTag("color-hue").performSemanticsAction(SemanticsActions.SetProgress) { it(90f) }
        rule.onNodeWithTag("color-strength-soft").performClick()
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>("hue:90:soft" to null), looks)
        assertEquals(listOf(true to false), changed)
    }

    // @feature:lists.edit
    @Test
    fun aCustomHueOpensWithItsSliderAndAPaletteSwatchTakesItsPlace() {
        show("Work", color = "hue:40")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("color-hue").assertExists()
        rule.onNodeWithTag("color-teal").performClick()
        assertEquals(0, count("color-hue"))
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>("teal" to null), looks)
    }
}
