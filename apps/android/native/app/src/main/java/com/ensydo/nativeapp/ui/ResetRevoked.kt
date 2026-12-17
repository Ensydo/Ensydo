package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Revoked

/**
 * What a password reset ended besides the sessions, in the web's words (`showRevoked`): what went
 * (`reset_revoked_keys` · …) and how to set it up again; null when it ended nothing else.
 */
@Composable
internal fun revokedDetail(r: Revoked): String? {
    if (r.apiKeys == 0 && r.agents == 0 && r.passkeys == 0) return null
    val external = r.apiKeys > 0 || r.agents > 0
    val what = listOfNotNull(
        if (r.apiKeys > 0) stringResource(R.string.reset_revoked_keys, r.apiKeys) else null,
        if (r.agents > 0) stringResource(R.string.reset_revoked_agents, r.agents) else null,
        if (r.passkeys > 0) stringResource(R.string.reset_revoked_passkeys, r.passkeys) else null,
    )
    val how = listOfNotNull(
        if (external) stringResource(R.string.reset_revoked_how) else null,
        if (r.passkeys > 0) stringResource(R.string.reset_revoked_passkeys_how) else null,
    )
    return "${what.joinToString(" · ")}. ${how.joinToString(" ")}"
}

/**
 * The reset's note (the web's `reset-revoked` warning): stock Material 3 (`SnackbarHost`, styled
 * by [EnsydoMaterial]), [bottom] above the box's bottom, until it's dismissed; [onGone] then.
 */
// @feature:account.forgot-password
@Composable
fun BoxScope.RevokedHost(revoked: Revoked?, bottom: Dp, onGone: () -> Unit) {
    val host = remember { SnackbarHostState() }
    val title = stringResource(R.string.reset_revoked)
    val detail = revoked?.let { revokedDetail(it) }
    val gone by rememberUpdatedState(onGone)
    LaunchedEffect(revoked) {
        revoked ?: return@LaunchedEffect
        if (detail == null) return@LaunchedEffect gone()
        host.showSnackbar(title, duration = SnackbarDuration.Indefinite)
        gone()
    }
    SnackbarHost(
        host,
        Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, bottom = bottom)
            .testTag("reset-revoked"),
    ) { data ->
        Snackbar(
            action = {
                TextButton(data::dismiss, Modifier.testTag("reset-revoked-done")) { Text(stringResource(R.string.action_done)) }
            },
        ) {
            Column {
                Text(data.visuals.message)
                if (detail != null) Text(detail)
            }
        }
    }
}
