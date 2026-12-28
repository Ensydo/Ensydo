package com.ensydo.nativeapp.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.ui.LocalWritten
import kotlinx.coroutines.delay

/** Once the store answered, how long a page waits for a thing the core doesn't have yet: a list just made is there with the next reread. */
private const val NOT_YET_MS = 1_000L

/**
 * Leaves the page ([onGone]) once what it shows is gone ([state] missing, or its model says so:
 * [gone]), deleted on another device say. Not while it's [below] the page the back gesture takes
 * away (the finger may go back), and only after a moment when it was never there.
 */
@Composable
fun <T> LeaveWhenGone(state: ScreenState<T>, below: Boolean, onGone: () -> Unit, gone: (T) -> Boolean = { false }) {
    val leave by rememberUpdatedState(onGone)
    val model = (state as? ScreenState.Ready)?.model
    var seen by remember { mutableStateOf(false) }
    val missing = state is ScreenState.Missing
    val left = missing || model != null && gone(model)
    val written by rememberUpdatedState(LocalWritten.current)
    LaunchedEffect(left, below, model != null) {
        if (left && !below) {
            if (missing && !seen) {
                written()
                delay(NOT_YET_MS)
            }
            leave()
        } else if (model != null) {
            seen = true
        }
    }
}
