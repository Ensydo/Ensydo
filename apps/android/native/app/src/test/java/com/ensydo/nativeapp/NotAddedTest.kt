package com.ensydo.nativeapp

import android.net.Uri
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What becomes of a new task and its files once its add ends (QbaTq6d6). */
// @feature:tasks.draft-kept
@RunWith(RobolectricTestRunner::class)
class NotAddedTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val ends = AddEnds()
    private val drafts = DraftFiles()
    private val kept = KeptDrafts(null, scope, Dispatchers.Unconfined)
    private var account: String? = "me"
    private val did = mutableListOf<String>()
    private val notAdded = NotAdded(
        scope, ends, drafts, kept, { account },
        attach = { task, files, _ -> did += "attach $task ${files.map { it.id }}" },
        rehome = { _, files, _ -> did += "rehome ${files.map { it.id }}" },
        tell = { did += "tell $it" },
    )
    private val photo = DraftFile("f1", Uri.parse("content://p/1"), "Photo.jpg", 3, "image/jpeg", lasting = true)
    private val key = drafts.open("me", listOf(photo))

    @After
    fun tearDown() = scope.cancel()

    private fun add(title: String = "Parcel", draft: NewTaskDraft? = null, keep: Boolean = true) {
        notAdded.watch(title, emptyList(), draft, NewCard(key, "l1"), 5, keep)
        ends.sent()
    }

    @Test
    fun addedItsFilesAttach() {
        add()
        ends.ended("t1")
        assertEquals(listOf("attach t1 [f1]"), did)
        assertNull(kept.value.value)
    }

    @Test
    fun failedItIsKeptWithItsFilesForTheNextCard() {
        add()
        ends.ended(null)
        assertEquals(listOf("tell Parcel"), did)
        val d = kept.value.value!!
        assertEquals(listOf(photo), d.lasting)
        // One that comes late goes there too.
        assertEquals(d.files, (drafts.closed(key) as DraftFiles.Closed.Moved).to)
        // The next card takes them over from the key they wait on.
        val next = drafts.open("me")
        drafts.move(d.files!!, next)
        assertEquals(listOf("f1"), drafts.ids(next))
    }

    @Test
    fun withoutATitleItIsSaidByTheNameItWouldHaveHad() {
        add("", NewTaskDraft("Notes", false, emptyList(), unnamed = "Unnamed task"))
        ends.ended(null)
        assertEquals(listOf("tell Unnamed task"), did)
        assertEquals("Notes", kept.value.value?.body)
    }

    @Test
    fun forAnotherAccountNothingIsKept() {
        add()
        account = "other"
        ends.ended(null)
        assertEquals(listOf("rehome [f1]"), did)
        assertNull(kept.value.value)
    }

    @Test
    fun signedOutMeanwhileNothingIsKept() {
        add()
        kept.signedOut()
        ends.ended(null)
        assertEquals(listOf("rehome [f1]"), did)
        assertNull(kept.value.value)
    }

    @Test
    fun oneSaidElsewhereIsNotKept() {
        add(keep = false)
        ends.ended(null)
        assertEquals(listOf("rehome [f1]"), did)
        assertNull(kept.value.value)
    }
}
