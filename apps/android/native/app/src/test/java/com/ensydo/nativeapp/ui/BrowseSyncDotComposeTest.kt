package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import com.ensydo.nativeapp.notes.NotesComposeTest
import org.junit.Test
import org.robolectric.annotation.Config

/** Browse's dot when sync fails (the web's browse-sync-dot): not while offline, syncing or synced, nor for this device only. */
class BrowseSyncDotComposeTest : NotesComposeTest() {
    private class Sync(val local: Boolean, val status: String, val error: String?)

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp")
    fun theDotShowsOnlyWhenSyncFails() {
        var sync by mutableStateOf(Sync(false, "idle", null))
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    val scope = rememberCoroutineScope()
                    BarLayer(
                        ui = remember { Chrome() },
                        cards = remember { BarCardState(scope) },
                        current = 0,
                        barAlpha = 1f,
                        barSink = 0f,
                        onPlace = { _, _ -> },
                        onSearchAgain = {},
                        onNewTask = {},
                        onHoldPick = {},
                        browse = {},
                        search = {},
                        syncDot = syncFailed(sync.local, sync.status, sync.error),
                    )
                }
            }
        }
        val dot = { rule.onNodeWithTag("browse-sync-dot", useUnmergedTree = true) }
        val failed = listOf(Sync(false, "error", "HTTP 413 storage_full"), Sync(false, "error", "HTTP 426 update_required"), Sync(false, "error", "HTTP 400"))
        val fine = listOf(
            Sync(false, "idle", null),
            Sync(false, "syncing", null),
            Sync(false, "error", "offline"),
            Sync(false, "error", "HTTP 503"),
            Sync(true, "error", "HTTP 400"),
        )
        for (s in failed) {
            sync = s
            dot().assertExists()
        }
        for (s in fine) {
            sync = s
            dot().assertDoesNotExist()
        }
        // On Browse's button, the one place the failure shows outside the account sheet.
        sync = failed.first()
        rule.onNode(hasTestTag("browse-sync-dot") and hasAnyAncestor(hasTestTag("nav-browse")), useUnmergedTree = true).assertExists()
    }
}
