package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.Upload
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.robolectric.annotation.Config

/** A task whose card closed while its files go up shows them coming in its row (the web's c0Z8SoSs). */
class RowUploadsTest : NotesComposeTest() {
    private val hub = FilesHub()

    private fun show(task: TaskRow) = rule.setContent {
        EnsydoTheme {
            CompositionLocalProvider(LocalUploads provides hub.uploads) {
                Box(Modifier.width(396.dp)) {
                    TaskRow(task, remember { Chrome() }, onOpen = {}, onCheck = { _, _ -> }, showList = false)
                }
            }
        }
    }

    private fun ring() = rule.onAllNodesWithTag("row-upload", useUnmergedTree = true)

    private fun ringAt(): Float =
        rule.onNodeWithTag("row-upload", useUnmergedTree = true).fetchSemanticsNode().config[SemanticsProperties.ProgressBarRangeInfo].current

    // @feature:attachments.upload-progress
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun aRowShowsItsFilesComingAndHowFarTheyAreThenNoRingOnceUp() {
        show(TaskRow("t1", "Scan the receipts", false, "l1"))
        ring().assertCountEquals(0)
        hub.started(Upload("a", "t1", "big.bin"))
        hub.started(Upload("b", "t1", "big2.bin"))
        // Another task's upload isn't this row's.
        hub.started(Upload("c", "t2", "other.bin"))
        rule.waitForIdle()
        ring().assertCountEquals(1)
        // Before anything went up, a sliver.
        assertEquals(0.04f, ringAt(), 0.001f)
        hub.note(FilesNote.Sent("a", 50, 100))
        hub.note(FilesNote.Sent("b", 100, 100))
        rule.waitForIdle()
        assertEquals(0.75f, ringAt(), 0.001f)
        for (t in listOf("a", "b")) hub.note(FilesNote.Done("attach", "t1", t, "x$t", "attached", null, null, null, null, null))
        rule.waitForIdle()
        ring().assertCountEquals(0)
    }

    @Test
    fun progressIsTheAverageOfEachFilesShareInHundredths() {
        val ups = listOf(Upload("a", "t", "a", 1, 3), Upload("b", "t", "b"), Upload("c", "u", "c", 5, 5))
        assertEquals(0.17f, FilesHub.progress(ups, "t")!!, 0.0001f)
        assertEquals(1f, FilesHub.progress(ups, "u")!!, 0.0001f)
        assertNull(FilesHub.progress(ups, "v"))
    }
}
