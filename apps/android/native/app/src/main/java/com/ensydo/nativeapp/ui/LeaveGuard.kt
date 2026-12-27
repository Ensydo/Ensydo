package com.ensydo.nativeapp.ui

import androidx.activity.compose.BackHandler
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import kotlinx.coroutines.delay

/**
 * Back on the last page there is (7TLYPFDU): it doesn't close the app, it says that another one does.
 * That one is the system's own, with its animation. One right after the first ([SETTLE_MS]) does
 * nothing, so a run of quick swipes through the pages ends on the last one instead of outside the app.
 */
@Stable
class LeaveGuard {
    /** Asked: the note shows. */
    var asked by mutableStateOf(false)
        internal set

    /** Back is the system's now, and closes the app. */
    var open by mutableStateOf(false)
        internal set
}

/** How long back does nothing after the one that asked. */
const val SETTLE_MS = 500L

/** Takes back while it's [enabled] (nothing left to go back to). Composed before what is over the page, whose back goes first. [byEsc]: it's a keyboard's Esc, which closes what's open and never the app. */
// @feature:views.url-links
@Composable
fun LeaveBack(guard: LeaveGuard, enabled: Boolean, byEsc: () -> Boolean = { false }) {
    val patience = LocalAccessibilityManager.current
    BackHandler(enabled && !guard.open) { if (!byEsc()) guard.asked = true }
    LaunchedEffect(enabled, guard.asked) {
        guard.open = false
        if (!enabled) guard.asked = false
        if (!guard.asked) return@LaunchedEffect
        val ms = patience?.calculateRecommendedTimeoutMillis(NOTE_MS, containsIcons = false, containsText = true, containsControls = true) ?: NOTE_MS
        delay(SETTLE_MS)
        guard.open = true
        delay(ms - SETTLE_MS)
        guard.open = false
        guard.asked = false
    }
}

/** What [guard] says: a message without a button, read out as the others. Swiped away, Back asks again. */
@Composable
fun LeaveNote(guard: LeaveGuard, ui: Chrome? = null) {
    val host = remember { SnackbarHostState() }
    val text = stringResource(R.string.leave_again)
    LaunchedEffect(guard.asked) {
        if (!guard.asked) return@LaunchedEffect
        host.showSnackbar(text, duration = SnackbarDuration.Indefinite)
        guard.asked = false
    }
    MessageHost(host, Modifier, {}) { MessagePill(it.visuals.message, it::dismiss, Modifier.testTag("leave-note")) }
    MessageUp(host, ui)
}
