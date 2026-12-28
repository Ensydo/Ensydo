package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.github.takahirom.roborazzi.captureScreenRoboImage
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** The app's one dropdown (HSqwpl8L). */
@Config(qualifiers = "w412dp-h420dp-xxhdpi")
class EnsydoMenuTest : NotesComposeTest() {
    private var open by mutableStateOf(true)
    private val did = mutableListOf<String>()

    /** The menu over a sheet, or over the plain page. */
    private fun show(sheet: Boolean) = rule.setContent {
        EnsydoTheme {
            val c = LocalColors.current.let { if (sheet) it.greySheet else it }
            CompositionLocalProvider(LocalColors provides c) {
                Box(Modifier.fillMaxSize().background(if (sheet) c.popover else c.background).padding(48.dp)) {
                    EnsydoMenu(open, { open = false }, Modifier.testTag("menu")) {
                        EnsydoMenuItem("Area", "area", icon = LucidePaths.Layers) { did += "area" }
                        EnsydoMenuItem("List", "list", icon = LucidePaths.List, picked = true) { did += "list" }
                        EnsydoMenuItem("Copy", "copy", icon = LucidePaths.Copy, stays = true) { did += "copy" }
                        MenuLine()
                        EnsydoMenuItem("Delete", "delete", icon = LucidePaths.Trash2, destructive = true) { did += "delete" }
                    }
                }
            }
        }
    }

    private fun picture(name: String, sheet: Boolean) {
        show(sheet)
        rule.waitForIdle()
        captureScreenRoboImage("screenshots/$name.png")
    }

    @Test
    fun sheetLight() = picture("menu-on-sheet-light", sheet = true)

    @Test
    @Config(qualifiers = "w412dp-h420dp-night-xxhdpi")
    fun sheetDark() = picture("menu-on-sheet-dark", sheet = true)

    @Test
    @Config(qualifiers = "w412dp-h420dp-night-xxhdpi")
    fun pageDark() = picture("menu-on-page-dark", sheet = false)

    @Test
    fun shortWordsStillMakeAFullMenu() {
        show(sheet = true)
        rule.onNodeWithTag("menu").assertWidthIsAtLeast(216.dp)
        rule.onNodeWithTag("area").assertWidthIsAtLeast(216.dp).assertHeightIsAtLeast(48.dp)
        rule.onNodeWithTag("list").assertIsSelected()
    }

    @Test
    fun aPickClosesItAndOneThatStaysDoesNot() {
        show(sheet = true)
        rule.onNodeWithTag("copy").performClick()
        rule.onNodeWithTag("delete").performClick()
        rule.onNodeWithTag("menu").assertDoesNotExist()
        assertEquals(listOf("copy", "delete"), did)
    }

    @Test
    fun noOtherFileMakesADropdownOfItsOwn() {
        val root = File("src/main/java")
        val own = root.walkTopDown().filter { it.extension == "kt" && Regex("""\bDropdownMenu\(""").containsMatchIn(it.readText()) }
        assertEquals("use EnsydoMenu", listOf("EnsydoMenu.kt"), own.map { it.name }.toList())
    }

    @Test
    fun noFileAsksInADialogOfItsOwn() {
        val own = File("src/main/java").walkTopDown().filter { it.extension == "kt" && Regex("""\bAlertDialog\(""").containsMatchIn(it.readText()) }
        assertEquals("use ConfirmSheet", emptyList<String>(), own.map { it.name }.toList())
    }
}
