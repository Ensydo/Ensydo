package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Test
import org.robolectric.annotation.Config

/** The recovery key's sheet (EHKDBskl): "I saved it" pressed while the sheet still rises leaves its second step in sight. */
@Config(qualifiers = "w412dp-h915dp-mdpi")
class RecoveryKeySheetTest : NotesComposeTest() {
    @Test
    fun aHeightChangeWhileTheSheetRisesThenATapLeavesTheNextStepInSight() {
        var open by mutableStateOf(false)
        var extra by mutableStateOf(300)
        val key = RecoveryKey("ABCD-EFGH-IJKL-MNOP")
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    EnsydoSheet(visible = open, onDismiss = {}, dismissible = false) {
                        Spacer(Modifier.height(extra.dp))
                        RecoveryKeyBody(key, "a@example.com", same = { t, k -> t == k.value }, onDone = {})
                    }
                }
            }
        }
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { open = true; Snapshot.sendApplyNotifications() }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        // The keyboard goes as it rises (the sign-up's sheet closing under it).
        rule.runOnUiThread { extra = 0; Snapshot.sendApplyNotifications() }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.onNodeWithTag("rk-next").assertIsDisplayed().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("rk-confirm").assertIsDisplayed()
    }

    @Test
    fun aTapWhileTheSheetRisesLeavesTheNextStepInSight() {
        var open by mutableStateOf(false)
        var key by mutableStateOf(RecoveryKey("ABCD-EFGH-IJKL-MNOP"))
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize()) {
                    EnsydoSheet(visible = open, onDismiss = {}, dismissible = false) {
                        RecoveryKeyBody(key, "a@example.com", same = { t, k -> t == k.value }, onDone = {})
                    }
                }
            }
        }
        for (frames in listOf(1, 2, 3, 4, 6, 8, 12, 16)) {
            rule.runOnUiThread { key = RecoveryKey("ABCD-EFGH-IJKL-MNO$frames") }
            rule.mainClock.autoAdvance = false
            rule.runOnUiThread { open = true; Snapshot.sendApplyNotifications() }
            repeat(frames) { rule.mainClock.advanceTimeByFrame() }
            rule.onNodeWithTag("rk-next", useUnmergedTree = true).performClick()
            rule.mainClock.autoAdvance = true
            rule.waitForIdle()
            rule.onNodeWithTag("rk-confirm").assertIsDisplayed()
            rule.runOnUiThread { open = false; Snapshot.sendApplyNotifications() }
            rule.waitForIdle()
        }
    }
}
