package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Banner
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.FormError
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.SheetText
import com.ensydo.nativeapp.ui.TextAction

/** The app's share requests (App.kt provides them while signed in): the sheet, and the pages' "Joining …" banners. */
val LocalShareRequests = staticCompositionLocalOf<ShareRequestsViewModel?> { null }

/**
 * The sheet "<Inviter> wants to share a list with you" (ShareRequests.svelte, yHxA385P) for the
 * first request not answered yet: who, their address, a changed key's warning, their security
 * code, Decline and Accept. Closing it without an answer leaves it for the next start. [active]:
 * signed in with an account.
 */
// @feature:share.admin-invite
@Composable
fun ShareRequestSheet(vm: ShareRequestsViewModel, active: Boolean) {
    LaunchedEffect(active) { vm.active(active) }
    val state by vm.state.collectAsState()
    val asking = state.asking
    EnsydoSheet(visible = asking != null, onDismiss = { asking?.let(vm::later) }) {
        val s = rememberHeld(asking != null, state)
        val row = s.asking ?: return@EnsydoSheet
        ShareRequestContent(row, s.answering != null, s.failed, onAccept = { vm.accept(row) }, onDecline = { vm.decline(row) }, refused = s.keyChanged)
    }
}

/** [ShareRequestSheet]'s inside. */
@Composable
fun ShareRequestContent(row: ShareRequestRow, busy: Boolean, failed: Boolean, onAccept: () -> Unit, onDecline: () -> Unit, refused: Boolean = false) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 12.dp).testTag("share-request")) {
        SheetHead(
            stringResource(if (row.toGroup) R.string.groups_request_title else R.string.share_request_title, row.name.ifEmpty { "?" }),
            tag = "share-request-title",
            icon = { PersonAvatar(row.avatar, 40.dp, Type.label) },
            lines = Int.MAX_VALUE,
        )
        row.email?.let { SheetText(it) }
        Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (row.keyChanged) KeyChangedNote(stringResource(R.string.invite_key_changed), "share-request-key-changed")
            if (row.fingerprint.isNotEmpty()) SecurityCode(row.fingerprint, "share-request-code")
        }
        // Refused: who asks or their key isn't what was shown; the core asks again, and the row shows what it is now.
        if (refused) FormError(stringResource(R.string.share_request_changed), "share-request-refused", inset = 20.dp)
        if (failed) FormError(stringResource(R.string.settings_offline), "share-request-failed", inset = 20.dp)
        // No Accept before the code is on screen: it would trust a key unseen.
        PrimaryButton(stringResource(R.string.invite_accept), "share-request-accept", enabled = !busy && row.fingerprint.isNotEmpty(), destructive = row.keyChanged, onClick = onAccept)
        TextAction(stringResource(R.string.invite_decline), "share-request-decline", Modifier.align(Alignment.CenterHorizontally), enabled = !busy, color = c.foreground, onClick = onDecline)
    }
}

/** "Joining <Inviter>'s list…" on top of the pages while an accepted request waits for its invitation. */
// @feature:share.admin-invite
@Composable
fun JoiningBanners(vm: ShareRequestsViewModel, modifier: Modifier = Modifier) {
    val state by vm.state.collectAsState()
    JoiningBannersContent(state.waiting, modifier)
}

/** [JoiningBanners] drawn from the requests [waiting]. */
@Composable
fun JoiningBannersContent(waiting: List<ShareRequestRow>, modifier: Modifier = Modifier) {
    if (waiting.isEmpty()) return
    Column(modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (r in waiting) {
            val name = r.name.ifEmpty { "?" }
            Banner(
                stringResource(if (r.toGroup) R.string.groups_request_joining else R.string.share_request_joining, name),
                stringResource(R.string.share_request_joining_desc, name),
                onClose = null,
                modifier = Modifier.testTag("share-request-joining"),
                offer = true,
                icon = LucidePaths.Hourglass,
            )
        }
    }
}
