package com.ensydo.nativeapp

import com.ensydo.nativeapp.ui.account.DeviceLinkAsk

/**
 * A sign-in waiting for its recovery key, put aside (`dropSignIn`) or its link put aside
 * (`dropLink`) while one of its flows runs (a link's check every 2 s): the core takes one account
 * flow at a time, so the drop waits for that one's end instead of racing it.
 */
internal class WaitingDrops {
    private var signIn = false
    private var link = false

    /** What a flow's end does. */
    enum class Next { Handle, DropSignIn }

    /** The sign-in put aside: true to send `dropSignIn` now; while a flow runs it waits for [ended]. */
    fun dropSignIn(flowRunning: Boolean): Boolean {
        if (!flowRunning) return true
        signIn = true
        return false
    }

    /** The link put aside: true to send `dropLink` now; while a flow runs it waits for [linkNow]. */
    fun dropLink(flowRunning: Boolean): Boolean {
        if (!flowRunning) return true
        link = true
        return false
    }

    /**
     * A flow ended. The sign-in put aside meanwhile goes now ([Next.DropSignIn], instead of
     * handling the outcome), unless that flow ended it anyway ([signedIn]: the recovery key or the
     * other device was quicker).
     */
    fun ended(signedIn: Boolean): Next {
        if (!signIn) return Next.Handle
        signIn = false
        link = false
        return if (signedIn) Next.Handle else Next.DropSignIn
    }

    /** After a flow's outcome, with none running: whether the link put aside meanwhile goes now (once, while the sign-in still [waits]). */
    fun linkNow(waits: Boolean): Boolean {
        if (!link) return false
        link = false
        return waits
    }

    fun clear() {
        signIn = false
        link = false
    }
}

/**
 * The approval of [ask] queued behind another account flow: it goes only if the ask is still the
 * one shown when that flow ended (not put aside with Cancel, nor replaced by another link, even
 * the same one opened again: each ask has its own [DeviceLinkAsk.token]).
 */
internal fun queuedApprove(ask: DeviceLinkAsk, current: () -> DeviceLinkAsk?, approve: () -> Unit): () -> Unit = {
    if (current()?.token == ask.token) approve()
}
