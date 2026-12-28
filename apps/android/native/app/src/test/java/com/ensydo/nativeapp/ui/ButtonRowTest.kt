package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.DaySheet
import com.ensydo.nativeapp.screens.routines.RoutineDaySheet
import com.ensydo.nativeapp.screens.routines.RoutineMenu
import com.ensydo.nativeapp.screens.routines.sampleDay
import com.ensydo.nativeapp.screens.share.ShareRequestContent
import com.ensydo.nativeapp.screens.share.ShareRequestsModel
import com.ensydo.nativeapp.ui.account.RecoveryKeyActions
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Buttons side by side never break a word (8bD84R6A): on a narrow phone, in both languages, at every text size. */
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ButtonRowTest : NotesComposeTest() {
    private var scale by mutableFloatStateOf(1f)

    private fun show(content: @Composable () -> Unit) = rule.setContent {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
            EnsydoTheme { content() }
        }
    }

    /** The texts with a line that ends inside a word or with "…", over the text sizes a phone has. */
    private fun broken(): List<String> = listOf(1f, 1.15f, 1.3f, 1.45f, 1.5f, 1.8f, 2f).flatMap { s ->
        scale = s
        rule.waitForIdle()
        val nodes = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue(nodes.isNotEmpty())
        nodes.mapNotNull { n ->
            val out = mutableListOf<TextLayoutResult>()
            rule.runOnIdle { n.config[SemanticsActions.GetTextLayoutResult].action!!(out) }
            val t = out.single()
            val text = t.layoutInput.text.text
            val inside = (0 until t.lineCount - 1).any { val e = t.getLineEnd(it); text[e - 1].isLetterOrDigit() && text[e].isLetterOrDigit() }
            "$text at $s".takeIf { inside || (0 until t.lineCount).any(t::isLineEllipsized) }
        }
    }

    private fun key() = show { RecoveryKeyActions(RecoveryKey("K7QM-2P4D-9XHV-RT3B-WC8N-JF5A-6EZG-YS1K"), "a@example.com", {}) }

    @Test
    @Config(qualifiers = "de-w360dp-h915dp-xxhdpi")
    fun recoveryKeyInGerman() {
        key()
        assertEquals(emptyList<String>(), broken())
    }

    @Test
    @Config(qualifiers = "w360dp-h915dp-xxhdpi")
    fun recoveryKeyInEnglish() {
        key()
        assertEquals(emptyList<String>(), broken())
        // Side by side where the words fit, one under another where they don't.
        fun top(tag: String) = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot().top
        assertTrue(top("rk-pdf") > top("rk-download"))
        scale = 1f
        rule.waitForIdle()
        assertEquals(top("rk-copy"), top("rk-pdf"))
    }

    @Test
    @Config(qualifiers = "de-w360dp-h915dp-xxhdpi")
    fun routineDayInGerman() {
        show { Column { RoutineDaySheet(DaySheet.Add, ScreenState.Ready(sampleDay), {}, {}) } }
        assertEquals(emptyList<String>(), broken())
    }

    @Test
    @Config(qualifiers = "de-w360dp-h915dp-xxhdpi")
    fun shareRequestInGerman() {
        val row = ShareRequestsModel.parse(JSONObject(javaClass.getResource("/share-requests.json")!!.readText())).requests.first()
        show { Column { ShareRequestContent(row, busy = false, failed = false, onAccept = {}, onDecline = {}) } }
        assertEquals(emptyList<String>(), broken())
    }

    @Test
    @Config(qualifiers = "de-w360dp-h915dp-xxhdpi")
    fun menuTilesInGerman() {
        show { Column { RoutineMenu(archived = false, watching = false, onEdit = {}, onMove = {}, onPick = {}) } }
        assertEquals(emptyList<String>(), broken())
    }

    @Test
    fun asManyAcrossAsFit() {
        assertEquals(3, buttonsAcross(count = 3, widest = 100, width = 316, gap = 8))
        assertEquals("never two and one", 1, buttonsAcross(count = 3, widest = 101, width = 316, gap = 8))
        assertEquals(2, buttonsAcross(count = 4, widest = 100, width = 316, gap = 8))
        assertEquals("wider than the row", 1, buttonsAcross(count = 2, widest = 400, width = 316, gap = 8))
        assertEquals(1, buttonsAcross(count = 1, widest = 100, width = 316, gap = 8))
    }
}
