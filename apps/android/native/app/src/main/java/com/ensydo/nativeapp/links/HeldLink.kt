package com.ensydo.nativeapp.links

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * A link to a view or task that came while signed out (feature `views.url-links`): kept until
 * [signedIn] says so, then opened with [open], as the web keeps the path through signing in. A
 * newer link takes the place of one still held.
 */
class HeldLink(
    private val scope: CoroutineScope,
    private val signedIn: Flow<Boolean>,
    private val open: suspend (String) -> Unit,
) {
    private var job: Job? = null

    /** The link that waits, for the app's saved state: it's held again when Android ended the process meanwhile. */
    var url: String? = null
        private set

    /** Keeps [url] until signed in, then opens it. */
    fun hold(url: String) {
        job?.cancel()
        this.url = url
        job = scope.launch {
            signedIn.first { it }
            this@HeldLink.url = null
            open(url)
        }
    }

    /** Whether a link waits for signing in. */
    val holding: Boolean get() = job?.isActive == true
}
