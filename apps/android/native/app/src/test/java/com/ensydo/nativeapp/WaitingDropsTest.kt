package com.ensydo.nativeapp

import com.ensydo.nativeapp.ui.account.DeviceLinkAsk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The waiting sign-in's drops while another of its flows runs, and a queued approval. */
class WaitingDropsTest {
    private val drops = WaitingDrops()

    // @feature:account.unlock-recovery-key
    @Test
    fun theSheetClosedDuringALinkCheckDropsTheSignInWhenTheCheckEnds() {
        assertFalse(drops.dropSignIn(flowRunning = true))
        assertEquals(WaitingDrops.Next.DropSignIn, drops.ended(signedIn = false))
        // Once: the next flow's end is handled as usual.
        assertEquals(WaitingDrops.Next.Handle, drops.ended(signedIn = false))
    }

    // @feature:account.unlock-recovery-key
    @Test
    fun aCheckThatSignedInMeanwhileStands() {
        assertFalse(drops.dropSignIn(flowRunning = true))
        assertEquals(WaitingDrops.Next.Handle, drops.ended(signedIn = true))
    }

    @Test
    fun withNoFlowRunningTheDropsGoAtOnce() {
        assertTrue(drops.dropSignIn(flowRunning = false))
        assertTrue(drops.dropLink(flowRunning = false))
        assertEquals(WaitingDrops.Next.Handle, drops.ended(signedIn = false))
        assertFalse(drops.linkNow(waits = true))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aLinkPutAsideDuringACheckGoesOnceTheCheckEnded() {
        assertFalse(drops.dropLink(flowRunning = true))
        assertEquals(WaitingDrops.Next.Handle, drops.ended(signedIn = false))
        assertTrue(drops.linkNow(waits = true))
        assertFalse(drops.linkNow(waits = true))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aLinkPutAsideAfterTheSignInEndedIsNotSent() {
        assertFalse(drops.dropLink(flowRunning = true))
        assertFalse(drops.linkNow(waits = false))
        // The sign-in dropped meanwhile takes the link with it.
        assertFalse(drops.dropLink(flowRunning = true))
        assertFalse(drops.dropSignIn(flowRunning = true))
        assertEquals(WaitingDrops.Next.DropSignIn, drops.ended(signedIn = false))
        assertFalse(drops.linkNow(waits = true))
    }

    @Test
    fun clearForgetsWhatWaited() {
        drops.dropSignIn(flowRunning = true)
        drops.dropLink(flowRunning = true)
        drops.clear()
        assertEquals(WaitingDrops.Next.Handle, drops.ended(signedIn = false))
        assertFalse(drops.linkNow(waits = true))
    }

    // @feature:account.unlock-other-device
    @Test
    fun aQueuedApprovalDoesNothingOnceTheAskWasCancelled() {
        val ask = DeviceLinkAsk("https://app.ensydo.com", "id", "hash", "secret")
        var shown: DeviceLinkAsk? = ask
        var approved = 0
        val queued = queuedApprove(ask, { shown }) { approved++ }
        shown = null
        queued()
        assertEquals(0, approved)
        // The same link opened again after the Cancel: a new ask, which asks for itself.
        shown = DeviceLinkAsk("https://app.ensydo.com", "id", "hash", "secret")
        queued()
        assertEquals(0, approved)
        // The ask still shown (busy or not): its approval goes.
        shown = ask.copy(busy = true)
        queued()
        assertEquals(1, approved)
    }
}
