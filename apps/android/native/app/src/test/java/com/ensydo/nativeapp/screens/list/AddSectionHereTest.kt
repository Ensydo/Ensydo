package com.ensydo.nativeapp.screens.list

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** + held's Section: offered while a list that can get one is on screen; it adds one at the end, to rename. */
class AddSectionHereTest : NotesComposeTest() {
    // @feature:tasks.add-hold-menu
    @Test
    fun itsSectionGoesToTheListsEndWhileTheListCanGetOne() {
        val asked = mutableListOf<Triple<String?, Boolean, String>>()
        val menus = SectionMenus(SectionActions({ _, _ -> }, { _, _ -> }, {}, { beside, before, name -> asked += Triple(beside, before, name) }))
        val ui = Chrome()
        var can by mutableStateOf(true)
        var shown by mutableStateOf(true)
        rule.setContent { if (shown) AddSectionHere(ui, menus.takeIf { can }) }
        rule.waitForIdle()
        assertNotNull(ui.addSection)
        ui.addSection?.invoke()
        assertEquals(listOf(Triple(null, false, "Add section")), asked)
        // The core made it: its name to type.
        menus.added("s1")
        assertEquals("s1", menus.renaming)
        can = false
        rule.waitForIdle()
        assertNull(ui.addSection)
        can = true
        rule.waitForIdle()
        shown = false
        rule.waitForIdle()
        assertNull(ui.addSection)
    }

    /** A name left as its field opened isn't sent: one from another device meanwhile stays (zrVb0iBW). */
    // @feature:sections.manage
    @Test
    fun aSectionsNameLeftAsItWasIsNotSent() {
        val named = mutableListOf<String>()
        val menus = SectionMenus(SectionActions({ id, name -> named += "$id:$name" }, { _, _ -> }, {}))
        val s = PartHead.Section("s1", "Shop", first = true, last = true)
        menus.pick(s, SectionPick.Rename)
        menus.renamed(s.copy(name = "Market"), "Shop")
        assertNull(menus.renaming)
        assertEquals(emptyList<String>(), named)
        menus.pick(s, SectionPick.Rename)
        menus.renamed(s, "Shops")
        assertEquals(listOf("s1:Shops"), named)
    }
}
