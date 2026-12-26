package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Banner
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Hourglass
import com.ensydo.nativeapp.ui.lucide.TriangleAlert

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
    val row = state.asking
    EnsydoSheet(visible = row != null, onDismiss = { row?.let(vm::later) }) {
        if (row == null) return@EnsydoSheet
        ShareRequestContent(row, state.answering != null, state.failed, onAccept = { vm.accept(row) }, onDecline = { vm.decline(row) }, refused = state.keyChanged)
    }
}

/** [ShareRequestSheet]'s inside. */
@Composable
fun ShareRequestContent(row: ShareRequestRow, busy: Boolean, failed: Boolean, onAccept: () -> Unit, onDecline: () -> Unit, refused: Boolean = false) {
    val c = LocalColors.current
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 20.dp).padding(top = 4.dp, bottom = 12.dp).testTag("share-request"),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PersonAvatar(row.avatar, 40.dp, Type.label)
            Column(Modifier.weight(1f)) {
                Txt(stringResource(R.string.share_request_title, row.name.ifEmpty { "?" }), Type.rowSemibold, c.foreground, Modifier.semantics { heading() }.testTag("share-request-title"), maxLines = atLarge(6, usual = 3))
                row.email?.let { Txt(it, Type.xs, c.mutedForeground, maxLines = atLarge()) }
            }
        }
        if (row.keyChanged) {
            Row(Modifier.testTag("share-request-key-changed"), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Ico(LucidePaths.TriangleAlert, c.destructive, 16.dp)
                Txt(stringResource(R.string.invite_key_changed), Type.body, c.destructive, maxLines = atLarge(Int.MAX_VALUE, usual = 5))
            }
        }
        if (row.fingerprint.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Txt(stringResource(R.string.share_security_code), Type.rowMedium, c.foreground)
                // 8 groups of 4, two rows, as the web's: whole at any text size, it's there to be compared.
                Column(
                    Modifier.fillMaxWidth()
                        .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                        .padding(horizontal = 12.dp, vertical = 8.dp)
                        .testTag("share-request-code")
                        .clearAndSetSemantics { contentDescription = row.fingerprint },
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    for (line in row.fingerprint.split(' ').chunked(4)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                            for (g in line) Txt(g, Type.body.copy(fontFamily = FontFamily.Monospace), c.foreground)
                        }
                    }
                }
                Txt(stringResource(R.string.share_security_hint), Type.xs, c.mutedForeground, maxLines = 3)
            }
        }
        // Refused: who asks or their key isn't what was shown; the core asks again, and the row shows what it is now.
        if (refused) Txt(stringResource(R.string.share_request_changed), Type.xs, c.destructive, Modifier.announced().testTag("share-request-refused"), maxLines = 3)
        if (failed) Txt(stringResource(R.string.settings_offline), Type.xs, c.destructive, Modifier.announced().testTag("share-request-failed"), maxLines = 3)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = onDecline, enabled = !busy, modifier = Modifier.weight(1f).testTag("share-request-decline")) {
                Text(stringResource(R.string.invite_decline), color = c.foreground)
            }
            // No Accept before the code is on screen: it would trust a key unseen.
            Button(
                onClick = onAccept,
                enabled = !busy && row.fingerprint.isNotEmpty(),
                colors = if (row.keyChanged) ButtonDefaults.buttonColors(containerColor = c.destructive) else ButtonDefaults.buttonColors(),
                modifier = Modifier.weight(1f).testTag("share-request-accept"),
            ) { Text(stringResource(R.string.invite_accept)) }
        }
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
                stringResource(R.string.share_request_joining, name),
                stringResource(R.string.share_request_joining_desc, name),
                onClose = null,
                modifier = Modifier.testTag("share-request-joining"),
                offer = true,
                icon = LucidePaths.Hourglass,
            )
        }
    }
}
