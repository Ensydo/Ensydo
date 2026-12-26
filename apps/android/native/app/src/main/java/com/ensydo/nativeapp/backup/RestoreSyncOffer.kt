package com.ensydo.nativeapp.backup

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.screens.onboarding.StartWays
import com.ensydo.nativeapp.ui.Banner

/**
 * The start screen's restore is done on a fresh device: sync is offered once, as a banner (the
 * web's `offerSyncAfterRestore`, sync-flow.svelte.ts), the way into a new account with what came
 * back. [onStart]: its Start syncing; [onClose]: its ×. Either puts it away.
 */
@Immutable
data class RestoreSyncOfferView(val onStart: () -> Unit, val onClose: () -> Unit)

/** The restore's sync offer a [com.ensydo.nativeapp.ui.Page] shows under its title; null: none. */
val LocalRestoreSyncOffer = compositionLocalOf<RestoreSyncOfferView?> { null }

/**
 * Whether the restore offers sync: only where the start screen sells it ([StartWays.SyncAndLogIn],
 * the web's `syncOffered`: a monthly price and a free trial). Unknown, or not for sale: no offer.
 */
fun offersSyncAfterRestore(ways: StartWays?): Boolean = ways == StartWays.SyncAndLogIn

// @feature:backup.restore
@Composable
fun RestoreSyncOffer(view: RestoreSyncOfferView, modifier: Modifier = Modifier) {
    Banner(
        stringResource(R.string.restore_sync_offer),
        null,
        onClose = view.onClose,
        modifier = modifier.testTag("restore-sync-offer"),
        action = stringResource(R.string.sync_start) to view.onStart,
        offer = true,
    )
}

/** Whether [s] shows the restore's sync offer: asked for, and still the profile on this device only it restored, open. */
fun showsRestoreSyncOffer(s: UiState): Boolean =
    s.restoreSyncOffer && s.phase == Phase.Ready && s.session?.local == true
