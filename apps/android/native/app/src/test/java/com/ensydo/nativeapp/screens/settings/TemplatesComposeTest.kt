package com.ensydo.nativeapp.screens.settings

import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Settings › Templates reads the core's templates screen and calls its actions: New list from a
 * template, Rename in a sheet (a blank name can't be saved), Delete; with none, the empty words.
 */
class TemplatesComposeTest : NotesComposeTest() {
    /** The core's templates screen, as the core's test pins it (`tests/lists.rs`). */
    private class Fake(val model: String) : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = model.takeIf { key == TemplatesModel.KEY }

        override fun send(event: () -> JSONObject) = Unit
    }

    private class Calls : TemplateActions {
        val calls = CopyOnWriteArrayList<String>()
        override fun use(t: TemplateRow) {
            calls.add("use ${t.id} ${t.storedIcon} ${t.color}")
        }

        override fun rename(id: String, name: String) {
            calls.add("rename $id $name")
        }

        override fun delete(id: String) {
            calls.add("delete $id")
        }
    }

    private val two = """{"screen":"templates","templates":[
        {"id":"x1","name":"Trip","icon":{"kind":"lucide","name":"plane"},"storedIcon":"lucide:plane","color":"blue","tasks":2},
        {"id":"x2","name":"","icon":{"kind":"lucide","name":"list"},"tasks":0}]}"""

    private fun open(model: String): Calls {
        val calls = Calls()
        val vm = TemplatesViewModel(Fake(model))
        rule.setContent { EnsydoTheme { TemplateSettings(vm, calls) } }
        await { count("settings-templates") > 0 }
        return calls
    }

    private fun tap(tag: String, i: Int = 0) = rule.onAllNodesWithTagUnmerged(tag)[i].performClick()

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagUnmerged(tag: String) =
        onAllNodes(androidx.compose.ui.test.hasTestTag(tag), useUnmergedTree = true)

    @Test
    fun parsesTheCoresModel() {
        val m = TemplatesModel.parse(JSONObject(two))
        assertEquals(listOf("x1", "x2"), m.templates.map { it.id })
        assertEquals("lucide:plane", m.templates[0].storedIcon)
        assertEquals("blue", m.templates[0].color)
        assertEquals(2, m.templates[0].tasks)
        assertNull(m.templates[1].storedIcon)
        assertNull(m.templates[1].color)
    }

    // @feature:settings.templates
    @Test
    fun each_template_makes_a_list_is_renamed_and_deleted() {
        val calls = open(two)
        await { count("template") == 2 }
        tap("template-use")
        tap("template-delete", 1)
        tap("template-rename")
        await { count("template-name-field") > 0 }
        val field = rule.onNodeWithTag("template-name-field", useUnmergedTree = true)
        field.performTextClearance()
        // Blank: Save does nothing.
        tap("template-name-save")
        field.performTextInput("Holiday")
        tap("template-name-save")
        await { calls.calls.size == 3 }
        assertEquals(listOf("use x1 lucide:plane blue", "delete x2", "rename x1 Holiday"), calls.calls.toList())
    }

    /** A name left as the sheet opened isn't sent: one from another device meanwhile stays (zrVb0iBW). */
    // @feature:settings.templates
    @Test
    fun a_name_left_as_it_was_is_not_sent() {
        val calls = open(two)
        await { count("template") == 2 }
        tap("template-rename")
        await { count("template-name-field") > 0 }
        tap("template-name-save")
        await { count("template-name-field") == 0 }
        assertEquals(emptyList<String>(), calls.calls.toList())
    }

    // @feature:settings.templates
    @Test
    fun none_yet_says_how_to_make_one() {
        open("""{"screen":"templates","templates":[]}""")
        await { count("templates-empty") == 1 }
    }

    /** Every template has a pencil and a bin: each says whose (eTJgNVCf). */
    // @feature:settings.templates
    @Test
    fun the_buttons_say_which_template() {
        open(two)
        await { count("template") == 2 }
        val names = TemplatesModel.parse(JSONObject(two)).templates.map { it.name.ifEmpty { "Untitled" } }
        fun said(tag: String) = rule.onAllNodesWithTagUnmerged(tag).fetchSemanticsNodes().mapNotNull { it.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription) { emptyList() }.firstOrNull() }
        assertEquals(names.map { "Rename template, $it" }, said("template-rename"))
        assertEquals(names.map { "Delete, $it" }, said("template-delete"))
    }
}
