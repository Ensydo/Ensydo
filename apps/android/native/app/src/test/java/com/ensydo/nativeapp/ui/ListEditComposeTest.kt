package com.ensydo.nativeapp.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseTemplate
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Test

/** New list and Edit list's sheet: what Create and Save hand on. */
class ListEditComposeTest : NotesComposeTest() {
    private val saved = mutableListOf<Pair<String?, String>>()
    private val looks = mutableListOf<Pair<String?, String?>>()
    private val changed = mutableListOf<Pair<Boolean, Boolean>>()
    private val templated = mutableListOf<String?>()
    private val placed = mutableListOf<String?>()
    private val marks = mutableListOf<Boolean?>()

    private fun show(
        name: String?,
        color: String? = null,
        icon: String? = null,
        templates: List<BrowseTemplate> = emptyList(),
        areas: List<BrowseArea> = emptyList(),
        startArea: String? = null,
        marked: Boolean? = null,
    ) {
        rule.setContent {
            EnsydoTheme {
                ListEditBody(name, color, icon, FakeColorPicker, templates = templates, areas = areas, startArea = startArea, marked = marked) { n, kind, c, i, t, into, mark ->
                    marks += mark
                    saved += n to kind
                    looks += c?.value to i?.value
                    changed += (c != null) to (i != null)
                    templated += t
                    placed += into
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
        assertEquals(listOf("Groceries" to "board"), saved)
    }

    /** The keyboard's Done creates it, as Enter in the web's form does: it only closed the keyboard. */
    // @feature:lists.create
    @Test
    fun theKeyboardsDoneCreatesTheList() {
        show(null)
        rule.onNodeWithTag("list-name").performTextInput("Groceries")
        rule.onNodeWithTag("list-name").performImeAction()
        assertEquals(listOf("Groceries" to "list"), saved)
    }

    /** A board starts with its own icon (the web's `KIND_ICON`), back to List with none. */
    // @feature:lists.create
    @Test
    fun aKindTakesItsIcon() {
        show(null, color = "red")
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-kind-list").performClick()
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("lucide:square-kanban"), looks.map { it.second })
        assertEquals(listOf(false to true), changed)
    }

    /** A notebook too (the web's New list kinds): its own icon and words, and Create hands it on. */
    // @feature:lists.create
    @Test
    fun aNewListCanBeANotebook() {
        show(null, color = "red")
        rule.onNodeWithTag("list-name").performTextInput("Ideas")
        rule.onNodeWithTag("list-kind-notebook").performClick()
        rule.onNodeWithTag("list-kind-explain").assertTextContains("Notes, each a page", substring = true)
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf("Ideas" to "notebook"), saved)
        assertEquals(listOf<String?>("lucide:notebook-pen"), looks.map { it.second })
    }

    /** An icon chosen first stays whatever kind is picked after (the web's `pickKind`). */
    // @feature:lists.create
    @Test
    fun aChosenIconStaysWhateverTheKind() {
        show(null, color = "red")
        rule.onNodeWithTag("list-icon-button").performClick()
        rule.onNodeWithTag("icon-search").performScrollTo().performTextInput("cart")
        await { rule.onAllNodesWithTag("icon-shopping-cart").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("icon-shopping-cart").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("list-icon-done").performClick()
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("lucide:shopping-cart"), looks.map { it.second })
    }

    /** A template's icon stays too: a board from a template starts with the template's. */
    // @feature:lists.create
    @Test
    fun aTemplatesIconStaysWhateverTheKind() {
        show(null, color = "red", templates = listOf(BrowseTemplate("tp", "Packing", "emoji:🧳", null)))
        rule.onNodeWithTag("list-template").performClick()
        rule.onNodeWithTag("list-template-tp").performClick()
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-kind-list").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("emoji:🧳"), looks.map { it.second })
    }

    /** What each kind is for, said under the kinds (the web's `list-kind-explain`). */
    // @feature:lists.create
    @Test
    fun theKindSaysWhatItIsFor() {
        show(null)
        rule.onNodeWithTag("list-kind-explain").assertTextContains("Tasks in order", substring = true)
        rule.onNodeWithTag("list-kind-board").performClick()
        rule.onNodeWithTag("list-kind-explain").assertTextContains("Cards in columns", substring = true)
        rule.onNodeWithTag("list-kind-explain").assertTextContains("any time under View", substring = true)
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
        assertEquals(0, count("list-area"))
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>(null), templated)
        // No area shown: none (a list without one shows in the first area).
        assertEquals(listOf<String?>(null), placed)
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
        assertEquals(listOf("Home Work" to "list"), saved)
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

    /** Another device's new name and looks, come while the sheet is open, stay: Save hands on only what was changed here (zrVb0iBW). */
    // @feature:lists.edit @feature:lists.color-on-tasks
    @Test
    fun whatChangedElsewhereWhileTheSheetIsOpenIsNotSentBack() {
        var there by mutableStateOf(false)
        val again = StateRestorationTester(rule)
        again.setContent {
            EnsydoTheme {
                ListEditBody(if (there) "Office" else "Work", if (there) "teal" else "red", if (there) "lucide:plane" else "lucide:house", FakeColorPicker, marked = there) { n, kind, c, i, _, _, mark ->
                    saved += n to kind
                    changed += (c != null) to (i != null)
                    marks += mark
                }
            }
        }
        there = true
        rule.waitForIdle()
        rule.onNodeWithTag("list-save").performClick()
        // Nor after Android ended the app meanwhile.
        again.emulateSavedInstanceStateRestore()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String>>(null to "list", null to "list"), saved)
        assertEquals(listOf(false to false, false to false), changed)
        assertEquals(listOf<Boolean?>(null, null), marks)
        rule.onNodeWithTag("list-name").performTextInput("Home ")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals("Home Work" to "list", saved.last())
    }

    /** The next free colour moved on meanwhile (a list made on another device). */
    // @feature:lists.create
    @Test
    fun aNewListGetsTheColourItShowed() {
        var free by mutableStateOf("red")
        rule.setContent {
            EnsydoTheme {
                ListEditBody(null, free, null, FakeColorPicker) { _, _, c, _, _, _, _ -> looks += c?.value to null }
            }
        }
        free = "teal"
        rule.onNodeWithTag("list-name").performTextInput("Groceries")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Pair<String?, String?>>("red" to null), looks)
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
        rule.onNodeWithTag("color-strength").assertContentDescriptionEquals("Strength")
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

    private fun area(id: String, name: String) = BrowseArea(id, name, false, emptyList(), color = "green", mine = true)

    /** New list's Area: it starts in the area shown (else the first), a pick puts it in another; Create hands it on. */
    // @feature:lists.create
    @Test
    fun aNewListGoesInTheAreaShownOrTheOnePicked() {
        val areas = listOf(area("a1", "Home"), area("a2", "Work"))
        show(null, areas = areas, startArea = "a2")
        rule.onNodeWithTag("list-area").performClick()
        rule.onNodeWithTag("list-area-a2").assertExists()
        rule.onNodeWithTag("list-area-a1").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("a1"), placed)
    }

    /** One area (or none): no Area row; the list goes in the area shown, or none. */
    // @feature:lists.create
    @Test
    fun oneAreaNoPickTheAreaShownTakesIt() {
        show(null, areas = listOf(area("a1", "Home")), startArea = "a1")
        assertEquals(0, count("list-area"))
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<String?>("a1"), placed)
    }

    /** Edit list's "Show the list colour on its tasks": starts as the list has it, Save hands it on; a new list has none. */
    // @feature:lists.color-on-tasks
    @Test
    fun editListMarksItsTasksWithItsColour() {
        show("Garden", color = "teal", marked = false)
        rule.onNodeWithTag("list-mark-tasks").assertIsOff().performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Boolean?>(true), marks)
    }

    @Test
    fun withoutAColourTheSwitchIsOffAndANewListHasNone() {
        show("Garden", color = null, marked = false)
        rule.onNodeWithTag("list-mark-tasks").assertIsNotEnabled()
        rule.onNodeWithTag("list-save").performClick()
        // Left as it was: not sent (the core keeps what it isn't given).
        assertEquals(listOf<Boolean?>(null), marks)
    }

    /** A Save that didn't touch the switch sends none: another device's change stays (YAFjltcK). */
    // @feature:lists.color-on-tasks
    @Test
    fun anUnchangedSwitchIsNotSent() {
        show("Garden", color = "teal", marked = true)
        rule.onNodeWithTag("list-name").performTextInput(" beds")
        rule.onNodeWithTag("list-save").performClick()
        // Turned off and on again: as it was, not sent either.
        rule.onNodeWithTag("list-mark-tasks").performClick()
        rule.onNodeWithTag("list-mark-tasks").performClick()
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Boolean?>(null, null), marks)
    }

    @Test
    fun aNewListHasNoSwitch() {
        show(null)
        rule.onNodeWithTag("list-mark-tasks").assertDoesNotExist()
        rule.onNodeWithTag("list-name").performTextInput("Groceries")
        rule.onNodeWithTag("list-save").performClick()
        assertEquals(listOf<Boolean?>(null), marks)
    }

    /** The areas New list offers: the user's own, not Shared with you, a legacy heading or another's. */
    // @feature:lists.create
    @Test
    fun newListOffersTheUsersOwnAreas() {
        val shared = BrowseArea(null, null, true, emptyList())
        val legacy = area("l", "Old").copy(legacy = true)
        val theirs = area("t", "Theirs").copy(mine = false)
        assertEquals(listOf("a1"), newListAreas(listOf(area("a1", "Home"), shared, legacy, theirs)).map { it.id })
    }
}
