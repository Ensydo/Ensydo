package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import kotlinx.coroutines.delay

/** A share is usually saved within this: no banner that only flashes at a start. */
private const val SOON_MS = 1_000L

/**
 * Over every screen while [waiting] shares aren't saved yet: it says so and what to do. [kept]: they
 * outlive the app's end; else they're kept only while it runs, which it says too. [ready]: signed in and unlocked, so what's missing is the
 * account's Inbox. No ×: it goes once they're saved.
 */
// @feature:capture.share-target
@Composable
fun BoxScope.ShareWaiting(waiting: Int, ready: Boolean, kept: Boolean) {
    var late by remember { mutableStateOf(false) }
    LaunchedEffect(waiting > 0) {
        late = false
        if (waiting > 0) {
            delay(SOON_MS)
            late = true
        }
    }
    if (!late || waiting == 0) return
    Banner(
        stringResource(R.string.share_waiting),
        stringResource(
            when {
                kept -> if (ready) R.string.share_kept_inbox else R.string.share_kept_locked
                ready -> R.string.share_waiting_inbox
                else -> R.string.share_waiting_locked
            },
        ),
        onClose = null,
        modifier = Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp).testTag("share-waiting"),
    )
}
