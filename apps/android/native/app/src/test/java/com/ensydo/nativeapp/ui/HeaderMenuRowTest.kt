package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.Plus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A row of a page's ⋮ menu: 44 dp, taller when its name needs a second line. */
@Config(qualifiers = "w412dp-h915dp-xxhdpi", fontScale = 1.3f)
class HeaderMenuRowTest : NotesComposeTest() {
    @Test
    fun aLongNameWrapsInsteadOfBeingCut() {
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.width(220.dp)) {
                    MenuRow(LucidePaths.Plus, "Archivieren", "short") {}
                    MenuRow(LucidePaths.Plus, "Beschreibung hinzufügen", "long") {}
                }
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        rule.onNodeWithText("Beschreibung hinzufügen", useUnmergedTree = true).fetchSemanticsNode()
            .config[SemanticsActions.GetTextLayoutResult].action!!(layouts)
        val text = layouts.single()
        assertEquals(2, text.lineCount)
        assertFalse("cut off", text.isLineEllipsized(1))
        val short = rule.onNodeWithTag("short").getUnclippedBoundsInRoot()
        val long = rule.onNodeWithTag("long").getUnclippedBoundsInRoot()
        assertEquals(44f, (short.bottom - short.top).value, 0.5f)
        assertTrue("room for both lines", with(rule.density) { (long.bottom - long.top).toPx() } >= text.size.height)
    }
}
