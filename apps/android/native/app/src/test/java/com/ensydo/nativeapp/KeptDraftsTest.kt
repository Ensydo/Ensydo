package com.ensydo.nativeapp

import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.ensydo.shared.Vault
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import javax.crypto.KeyGenerator

/**
 * What's kept of a new task given up (the web's kept-draft.svelte.test.ts): kept for the next one,
 * saved as it's written, gone once added; in a file sealed with this phone's key, so a new process
 * (the app killed in the background) starts the next new task with it.
 */
// @feature:tasks.draft-kept
@RunWith(RobolectricTestRunner::class)
class KeptDraftsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private lateinit var file: File

    @Before
    fun setUp() {
        Vault.testKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        file = File.createTempFile("kept", "draft").also { it.delete() }
    }

    @After
    fun tearDown() {
        scope.cancel()
        io.close()
        file.delete()
        Vault.testKey = null
    }

    private val parcel = KeptDraft(
        "Pick up the parcel",
        ignored = listOf("tomorrow"),
        body = "At the post office",
        checklistMode = true,
        lines = listOf(DraftLine("d0", "ID card"), DraftLine("d1", "Slip", done = true)),
        picks = """{"priority":2}""",
        list = "inbox",
    )

    /** The file's thread: one, so a task queued after the writes runs once they're done. */
    private val io = Executors.newSingleThreadExecutor().asCoroutineDispatcher()

    private fun store() = KeptDrafts({ file }, scope, io)

    /** Every write (or read) asked for so far is done. */
    private fun written() = runBlocking { withContext(io) {} }

    /** A new process: what the file holds, once read. */
    private fun reopened(): KeptDraft? {
        val s = store()
        s.load()
        written()
        return s.value.value
    }

    @Test
    fun keptForTheNextOneAndInANewProcess() {
        val s = store()
        s.keep(parcel)
        assertEquals(parcel, s.value.value)
        written()
        // Sealed: nothing of it in the clear.
        val stored = file.readText()
        assertTrue(Vault.isSealed(stored))
        assertFalse(stored.contains("parcel"))
        val back = reopened()!!
        assertTrue(back.sameText(parcel))
        assertEquals(parcel.picks, back.picks)
        assertEquals("inbox", back.list)
    }

    // Its picked files come back too in a new process (the app left with Back on Android 11 and older ends
    // there): the leave to read them is kept as long, and given back for those no draft has any more.
    @Test
    fun itsPickedFilesAreKeptInANewProcess() {
        val leave = FileLeave(ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver)
        fun file(name: String, lasting: Boolean) =
            DraftFile(name, Uri.parse("content://docs/$name"), "$name.pdf", 7, "application/pdf", lasting = lasting)
        val offer = file("offer", leave.keep(Uri.parse("content://docs/offer")))
        assertTrue(offer.lasting)
        leave.keep(Uri.parse("content://docs/attached"))
        // Files alone, without any text.
        store().keep(KeptDraft("", files = "new:ada:1", hasFiles = true, lasting = listOf(offer)))
        written()
        assertTrue(Vault.isSealed(file.readText()))

        val drafts = DraftFiles()
        val s = KeptDrafts({ file }, scope, io, reopen = { drafts.open("", it) }, leave = leave)
        s.load()
        written()
        val back = s.value.value!!
        assertTrue(back.hasContent)
        val card = drafts.open("ada")
        drafts.move(back.files!!, card)
        val f = drafts.lasting(card).single()
        assertEquals(offer.copy(id = f.id), f)
        assertEquals(setOf(offer.uri), leave.held())
    }

    @Test
    fun nothingWrittenKeepsNothing() {
        val s = store()
        s.keep(parcel)
        s.keep(KeptDraft("  "))
        assertNull(s.value.value)
        written()
        assertFalse(file.exists())
    }

    // Saved as it's written: killed with the card open, the next start begins with it (GtVBqv8a).
    @Test
    fun savedAsItsWrittenWithoutGivingUpWhatsKept() {
        val s = store()
        s.keep(KeptDraft("Older"))
        s.save(parcel)
        // What's kept for cards opened meanwhile stays.
        assertEquals("Older", s.value.value?.title)
        written()
        assertEquals(parcel.title, reopened()?.title)
        // Added: the file holds what's kept again.
        s.release()
        written()
        assertEquals("Older", reopened()?.title)
        s.forget()
        written()
        assertNull(reopened())
    }

    @Test
    fun aFileThatDoesNotReadIsNothing() {
        file.writeText("not sealed, not JSON")
        assertNull(reopened())
        assertNull(KeptDraft.read("{"))
    }

    // Kept by a version whose checklist button only hid the lines: they show again, else adding the
    // task would leave them out.
    // @feature:tasks.draft-kept
    @Test
    fun linesKeptWithTheChecklistOffShowAgain() {
        val old = KeptDraft.read("""{"text":"Shop","listMode":false,"lines":[{"text":"Oat milk","ticked":false}]}""")!!
        assertEquals(listOf("Oat milk"), old.lines.map { it.text })
        assertEquals(true, old.checklistMode)
        assertEquals(false, KeptDraft.read("""{"text":"Shop","listMode":false,"lines":[]}""")!!.checklistMode)
    }

    /** Holds the file's thread until the latch is let go: what's asked meanwhile runs after it, in order. */
    private fun held(): CountDownLatch = CountDownLatch(1).also { gate -> scope.launch(io) { gate.await() } }

    // Signed out: the file goes, and a card of that account still open keeps and saves nothing (its
    // last save, its give-up), so the next account's new task doesn't start with it.
    @Test
    fun signedOutItsGoneAndItsAccountsCardsKeepNothing() {
        val s = store()
        val account = s.account
        s.keep(parcel, account)
        s.signedOut()
        s.save(KeptDraft("Payslip"), account)
        s.keep(KeptDraft("Payslip"), account)
        s.release(account)
        s.forget(account)
        assertNull(s.value.value)
        written()
        assertFalse(file.exists())
        assertNull(reopened())
        // The next account's are kept again.
        s.keep(KeptDraft("Groceries"))
        written()
        assertEquals("Groceries", reopened()?.title)
    }

    // Read at the start while a new task is saved: what the file kept still counts (the save isn't kept).
    @Test
    fun aSaveWhileItsReadDoesNotLoseWhatWasKept() {
        store().keep(parcel)
        written()
        val s = store()
        val gate = held()
        s.load()
        s.save(KeptDraft("Being written"))
        gate.countDown()
        written()
        assertEquals(parcel.title, s.value.value?.title)
    }

    // Dropped (or signed out) while it's read: it doesn't come back.
    @Test
    fun aForgetWhileItsReadIsNotUndone() {
        store().keep(parcel)
        written()
        val s = store()
        val gate = held()
        s.load()
        s.forget()
        gate.countDown()
        written()
        assertNull(s.value.value)
        assertFalse(file.exists())
    }

    // The screen (or the view model) that asked is gone before the write ran: it's written anyway.
    @Test
    fun aWriteIsNotCutOffWithItsScope() {
        val job = Job()
        val s = KeptDrafts({ file }, CoroutineScope(job + Dispatchers.Default), io)
        val gate = held()
        s.keep(parcel)
        job.cancel()
        gate.countDown()
        written()
        assertEquals(parcel.title, reopened()?.title)
    }
}
