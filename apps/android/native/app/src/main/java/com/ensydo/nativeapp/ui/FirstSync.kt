package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.nav.Route
import java.text.NumberFormat

/**
 * This device's first sync (the core's `firstSync`), as the page shows it in its rows' place: the
 * web's `FirstSync` (apps/web/src/lib/components/app/FirstSync.svelte). [pulled]: the records it
 * brought so far; [still]: some of it is here already (the lists), so it only says it's still
 * coming; [sync]: where the sync stands (offline or failed: it says so, with Try again).
 */
@Immutable
data class FirstSyncView(val pulled: Long, val still: Boolean, val sync: SyncShown) {
    companion object {
        /**
         * The first sync's view while it's on and [route] is one of the pages it fills (the task
         * views: the web's main pane), else null.
         */
        fun of(route: Route, state: UiState): FirstSyncView? {
            // A profile on this device only never syncs: its tasks are all here (the web's `!local`).
            if (state.session?.local == true) return null
            val pulled = state.firstSyncPulled ?: return null
            val fills = route is Route.Inbox || route is Route.Today || route is Route.Upcoming ||
                route is Route.List || route is Route.Area || route is Route.View || route is Route.Tag
            if (!fills) return null
            val browse = state.browse
            val still = browse != null && (browse.inbox != null || browse.areas.any { it.lists.isNotEmpty() })
            return FirstSyncView(pulled, still, AccountView.of("", "", state.syncStatus, state.syncError, "").sync)
        }
    }
}

/** The first sync a [Page] shows in its rows' place; null: the page's own rows. */
val LocalFirstSync = compositionLocalOf<FirstSyncView?> { null }

/** Try again on the first sync's notice (a sync now). */
val LocalFirstSyncRetry = compositionLocalOf<() -> Unit> { {} }

// @feature:sync.first-sync
@Composable
fun FirstSync(view: FirstSyncView, onTryAgain: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val stuck = view.sync == SyncShown.Offline || view.sync == SyncShown.Error
    val count = if (view.pulled > 0) {
        pluralStringResource(R.plurals.first_sync_count, view.pulled.coerceAtMost(Int.MAX_VALUE.toLong()).toInt(), NumberFormat.getIntegerInstance().format(view.pulled))
    } else {
        ""
    }
    Column(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("first-sync"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
    ) {
        val text = Modifier.widthIn(max = 384.dp)
        if (stuck) {
            SyncIcon(view.sync, 32.dp)
            Txt(
                stringResource(if (view.sync == SyncShown.Offline) R.string.first_sync_offline else R.string.first_sync_error),
                Type.meta,
                c.mutedForeground,
                text.testTag("first-sync-text"),
                maxLines = Int.MAX_VALUE,
                align = TextAlign.Center,
            )
            OutlinedButton(onTryAgain, Modifier.testTag("first-sync-retry")) { Text(stringResource(R.string.action_try_again)) }
        } else {
            if (view.still) {
                Txt(
                    stringResource(R.string.first_sync_still) + if (count.isNotEmpty()) " · $count" else "",
                    Type.meta,
                    c.mutedForeground,
                    text.testTag("first-sync-text"),
                    maxLines = Int.MAX_VALUE,
                    align = TextAlign.Center,
                )
            } else {
                // The title with its line just under it (the web's -mt-2 in a gap-3 column).
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Txt(
                        stringResource(R.string.first_sync_title),
                        Type.rowSemibold,
                        c.foreground,
                        text.testTag("first-sync-text"),
                        maxLines = Int.MAX_VALUE,
                        align = TextAlign.Center,
                    )
                    Txt(
                        stringResource(R.string.first_sync_desc),
                        Type.meta,
                        c.mutedForeground,
                        text,
                        maxLines = Int.MAX_VALUE,
                        align = TextAlign.Center,
                    )
                }
                // Always there (empty until the first page): the text above doesn't move when it fills.
                Txt(count, Type.meta, c.mutedForeground, text.heightIn(min = 20.dp).testTag("first-sync-count"), align = TextAlign.Center)
            }
            // Below the text, in its own row; with animations off it stands still (as PageLoading).
            val size = if (view.still) 20.dp else 32.dp
            val stroke = if (view.still) 2.dp else 3.dp
            val spinner = Modifier.size(size).testTag("first-sync-spinner")
            if (LocalMotion.current.reduced) {
                CircularProgressIndicator({ 0.25f }, spinner, color = c.primary, trackColor = c.border, strokeWidth = stroke)
            } else {
                CircularProgressIndicator(spinner, color = c.primary, trackColor = c.border, strokeWidth = stroke)
            }
        }
    }
}
