package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.FieldGroup
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SITE
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.openInBrowser
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.SheetLook
import com.ensydo.nativeapp.ui.SheetText
import java.util.Locale

/**
 * A Share asked for in a profile on this device only (the web's SyncNeededSheet, gFiOFrVt): sharing
 * needs sync, what it gives, then Start syncing to share ([onStart], shown when [canStart]) · Not now.
 * [name]: the list's, area's or routine's while it's open; null: closed.
 */
// @feature:onboarding.local-mode
@Composable
fun SyncNeededHost(name: String?, canStart: Boolean, onStart: () -> Unit, onDismiss: () -> Unit) {
    // Kept while the sheet goes down, so its title doesn't vanish mid-slide.
    val shown = rememberHeld(name != null, name)
    EnsydoSheet(visible = name != null, onDismiss = onDismiss, look = SheetLook.Tiles) {
        SheetForm {
            if (shown != null) {
                SyncNeededBody(shown, canStart, onStart = {
                    onDismiss()
                    onStart()
                }, onNotNow = onDismiss)
            }
        }
    }
}

/** The sheet's words and buttons (the web's SyncNeededSheet body; its price lines wait for billing on Android). */
@Composable
internal fun ColumnScope.SyncNeededBody(name: String, canStart: Boolean, onStart: () -> Unit, onNotNow: () -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    SheetHead(stringResource(R.string.share_title, name), lines = 3)
    SheetText(stringResource(R.string.sync_needed_share_desc))
    FieldGroup(Modifier.testTag("sync-needed")) {
        Perk(stringResource(R.string.sync_needed_share_free))
        Perk(stringResource(R.string.sync_needed_share_together))
        Perk(stringResource(R.string.sync_needed_share_e2e)) {
            // The web's EncryptionLink: the guide's page on sync and encryption.
            TextAction(
                stringResource(R.string.encryption_learn_more) + " ↗",
                "encryption-learn-more",
                style = Type.rowMedium,
                color = c.primaryText,
                inset = 0.dp,
            ) { openInBrowser(context, encryptionGuide()) }
        }
    }
    Spacer(Modifier.height(8.dp))
    // Start syncing waits for its flow on Android (sync.start, a1jkqT0O): until then the sheet only says why.
    if (canStart) PrimaryButton(stringResource(R.string.sync_needed_share_go), "sync-needed-go", onClick = onStart)
    TextAction(stringResource(R.string.sync_needed_not_now), "sync-needed-not-now", Modifier.align(Alignment.CenterHorizontally), onClick = onNotNow)
    Spacer(Modifier.height(8.dp))
}

/** One thing sharing gives, after a check; [more] under its words. */
@Composable
private fun Perk(text: String, more: (@Composable () -> Unit)? = null) {
    val c = LocalColors.current
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
        Ico(LucidePaths.Check, c.foreground, 18.dp, modifier = Modifier.padding(top = 2.dp))
        Column {
            Txt(text, Type.row, c.foreground, maxLines = 3)
            more?.invoke()
        }
    }
}

/** The web's `siteEncryption()`: the guide's Sync page, German under /de/. */
private fun encryptionGuide(): String = "$SITE${if (Locale.getDefault().language == "de") "de/" else ""}guide/sync/"
