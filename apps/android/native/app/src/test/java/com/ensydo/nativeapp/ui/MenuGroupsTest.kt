package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.Plus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A page's ⋮ in groups (MGk4MvrT), and the even margin round a segmented control's parts. */
class MenuGroupsTest : NotesComposeTest() {
    private fun at(tag: String) = rule.onNodeWithTag(tag).getUnclippedBoundsInRoot()

    // @feature:lists.menu
    @Test
    fun aLineStandsBetweenGroupsAndOnlyThere() {
        var middle by mutableStateOf(true)
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.width(240.dp).testTag("menu")) {
                    MenuGroups(
                        {},
                        { MenuRow(LucidePaths.Plus, "Edit", "edit") {}; MenuRow(LucidePaths.Plus, "Describe", "describe") {} },
                        { if (middle) MenuRow(LucidePaths.Plus, "Share", "share") {} },
                        { MenuRow(LucidePaths.Plus, "Delete", "delete") {} },
                        {},
                    )
                }
            }
        }
        val line = 9f
        assertEquals("rows of one group touch", at("edit").bottom.value, at("describe").top.value, 0.5f)
        assertEquals("nothing above the first", at("menu").top.value, at("edit").top.value, 0.5f)
        assertEquals(line, (at("share").top - at("describe").bottom).value, 0.5f)
        assertEquals(line, (at("delete").top - at("share").bottom).value, 0.5f)
        assertEquals("nothing below the last", at("menu").bottom.value, at("delete").bottom.value, 0.5f)
        // A group that goes takes its line along.
        middle = false
        rule.waitForIdle()
        assertEquals(line, (at("delete").top - at("describe").bottom).value, 0.5f)
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Test
    fun aSwitchersMarginIsTheSameOnEverySide() {
        rule.setContent {
            EnsydoTheme {
                Column(Modifier.width(300.dp)) {
                    Segments(Modifier.testTag("track")) {
                        for (i in 0..1) SegmentedButton(i == 0, {}, SegmentedButtonDefaults.itemShape(i, 2), Modifier.testTag("part$i")) { Text("$i") }
                    }
                }
            }
        }
        val track = at("track")
        val part = at("part0")
        val side = (part.left - track.left).value
        assertTrue("$side", side in 2.5f..3.5f)
        assertEquals(side, (part.top - track.top).value, 0.5f)
        assertEquals(side, (track.bottom - part.bottom).value, 0.5f)
    }
}
