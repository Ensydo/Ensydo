package com.ensydo.nativeapp.screens.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ShieldCheck
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.FontWeights

/** The start screen's taps. */
class StartActions(
    /** Get started: a profile on this device only. */
    val onStart: () -> Unit,
    /** Sync my devices: an account on the server, created in the sign-in sheet. */
    val onSync: () -> Unit,
    /** Log in to an account another device set up. */
    val onLogin: () -> Unit,
)

/**
 * The first start without an account (the web's StartScreen, the start lab's K2): one big Get
 * started sets the app up on this device only, a line under it says it's free, with every feature,
 * private here; the ways with an account are a row of quiet links, Sync my devices · Log in.
 * [busy]: Get started was tapped (a moment). [error]: why the last start didn't open.
 * [local]: Get started is offered (the developer switch, or a local profile kept here to open
 * again); [accounts]: the ways with an account are (not over a kept local profile: a log-in would
 * replace its key).
 */
// @feature:onboarding.start-choice
@Composable
fun StartScreen(busy: Boolean, error: String?, actions: StartActions, local: Boolean = true, accounts: Boolean = true) {
    val c = LocalColors.current
    Box(
        Modifier.fillMaxSize().background(c.background).safeDrawingPadding().testTag("start-screen"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(horizontal = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt("Ensydo", Type.title, c.foreground)
            Spacer(Modifier.height(6.dp))
            Txt(stringResource(R.string.start_tagline), Type.body, c.mutedForeground, maxLines = 2)
            Spacer(Modifier.height(28.dp))
            // "device": the session kept here (a local profile's or an account's) or a new one
            // couldn't be read or written for now (the Keystore); Get started tries it again.
            val said = when (error) {
                "local_keys" -> R.string.local_keys_missing
                "device" -> R.string.start_kept_unreadable
                else -> null
            }
            if (said != null) {
                Txt(
                    stringResource(said),
                    Type.xs,
                    c.destructive,
                    Modifier.padding(horizontal = 20.dp, vertical = 4.dp).testTag("start-error"),
                    maxLines = 3,
                )
            }
            // @feature:onboarding.local-mode
            if (local) {
                PrimaryButton(stringResource(R.string.start_get_started), "start-go", enabled = !busy, onClick = actions.onStart)
                // What Get started gives, in one line with a shield: free, all features, private here.
                Row(
                    Modifier.padding(horizontal = 16.dp).testTag("start-fine"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Ico(LucidePaths.ShieldCheck, c.mutedForeground, size = 14.dp)
                    Txt(stringResource(R.string.start_caption), Type.xs, c.mutedForeground, maxLines = 2)
                }
                Spacer(Modifier.height(20.dp))
            }
            // Without Get started, Sync my devices is the one big button.
            if (accounts && !local) {
                PrimaryButton(stringResource(R.string.start_sync_link), "start-create", enabled = !busy, onClick = actions.onSync)
                Spacer(Modifier.height(12.dp))
            }
            // The ways with an account as one row of quiet links.
            if (accounts) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val link = Type.bodyMedium.copy(fontWeight = FontWeights.fontMedium, textAlign = TextAlign.Center)
                if (local) {
                    Txt(
                        stringResource(R.string.start_sync_link),
                        link,
                        c.foreground,
                        Modifier.tap(enabled = !busy, onClick = actions.onSync).padding(8.dp).testTag("start-create"),
                    )
                    Txt("·", Type.body, c.mutedForeground)
                }
                Txt(
                    stringResource(R.string.action_login),
                    link,
                    c.foreground,
                    Modifier.tap(enabled = !busy, onClick = actions.onLogin).padding(8.dp).testTag("start-login"),
                )
            }
        }
    }
}

@Preview(widthDp = 412, heightDp = 800)
@Composable
private fun StartScreenPreview() {
    EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {})) }
}
