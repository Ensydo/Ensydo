package com.ensydo.nativeapp.ui

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Looper
import android.os.ParcelFileDescriptor
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.CardComment
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.CardFacts
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.PickedFile
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.selection.BatchEvents
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.io.FileNotFoundException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The open card while its task moves to another list ([CardFollow]): it's a new task there, and the card
 * goes on with it, on the real core (`-PrustLib`, skipped without it).
 */
@RunWith(RobolectricTestRunner::class)
class CardFollowRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private val scope = CoroutineScope(Dispatchers.Main)

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
    }

    @After
    fun done() {
        Slow.go.countDown()
        scope.cancel()
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, ms: Long = 20_000, done: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** A local profile with the list Errands and one task in the Inbox, and that task's id. */
    private fun started(): Pair<AppViewModel, String> {
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        vm.createList("Errands", board = false, color = null, icon = null)
        until("the list") { errands(vm) != null }
        val before = vm.addEnds.newest
        vm.addTask("Buy milk", inbox = true)
        until("the task") { vm.addEnds.newest != before }
        return vm to vm.addEnds.newest!!
    }

    private fun errands(vm: AppViewModel): String? = vm.states.value.browse?.areas.orEmpty().flatMap { it.lists }.firstOrNull { it.name == "Errands" }?.id

    private fun open(vm: AppViewModel, id: String) = CardRequest(TaskRow(id = id, title = "Buy milk", done = false, listId = vm.states.value.inboxId), CardOrigin.None)

    private fun ended(job: Job) = until("the move") { job.isCompleted }

    // @feature:tasks.move
    @Test
    fun movedToAnotherListTheCardStaysAndGoesOnWithTheNewTask() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        val list = errands(vm)!!
        val ui = Chrome()
        val req = open(vm, id)
        ui.card = req
        vm.keepCommentDraft(id, "Oat or cow?")
        val follow = CardFollow(vm, ui, req.nonce)
        ended(scope.launch { follow.move(list, null) })
        val now = ui.card!!
        assertEquals("the same card", req.nonce, now.nonce)
        assertNotEquals(id, now.task!!.id)
        assertEquals(list, now.task!!.listId)
        assertFalse(follow.moving)
        // The old task's screen may say only now that it's gone: the card is the new one's already.
        assertFalse(follow.closesFor(id))
        assertTrue(follow.closesFor(now.task!!.id))
        // What was being written goes along.
        assertEquals("Oat or cow?", vm.commentDrafts.value[now.task!!.id])
        assertEquals("", vm.commentDrafts.value[id])

        // And back again, from the menu still open.
        ended(scope.launch { follow.move(vm.states.value.inboxId!!, null) })
        assertEquals(vm.states.value.inboxId, ui.card!!.task!!.listId)
        assertEquals(req.nonce, ui.card!!.nonce)
    }

    /** A file the core can't read before [go]: its comment is on its way until then. */
    class Slow : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor? = null
        override fun getType(uri: Uri) = "application/pdf"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
            go.await(30, TimeUnit.SECONDS)
            throw FileNotFoundException()
        }

        companion object {
            @Volatile var go = CountDownLatch(1)
        }
    }

    // @feature:comments.add
    // @feature:tasks.move
    @Test
    fun aCommentsPickedFilesGoAlongAndSentOnTheWayItLeavesNothing() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Slow.go = CountDownLatch(1)
        Robolectric.buildContentProvider(Slow::class.java).create("slow.test")
        val (vm, id) = started()
        val ui = Chrome()
        val req = open(vm, id)
        ui.card = req
        val follow = CardFollow(vm, ui, req.nonce)
        val file = PickedFile("content://slow.test/a", "Tickets.pdf", 2_000, "application/pdf")
        vm.keepCommentDraft(id, "Look")
        vm.commentFiles.add(id, listOf(file))

        ended(scope.launch { follow.move(errands(vm)!!, null) })
        val there = ui.card!!.task!!.id
        assertNotEquals(id, there)
        assertEquals(listOf(file), vm.commentFiles.pending.value[there]?.files)
        assertNull(vm.commentFiles.pending.value[id])

        // Sent, and moved back while its file goes up.
        vm.addComment(there, "Look")
        val transfer = vm.commentFiles.pending.value[there]!!.transfer!!
        ended(scope.launch { follow.move(vm.states.value.inboxId!!, null) })
        val back = ui.card!!.task!!.id
        assertNotEquals(there, back)
        assertEquals(transfer, vm.commentFiles.pending.value[back]?.transfer)
        assertEquals("Look", vm.commentDrafts.value[back])
        vm.commentWritten(FilesNote.Done("comment", null, transfer, "c1", "commented", null, null, null, null, null))
        assertNull(vm.commentFiles.pending.value[back])
        assertEquals("", vm.commentDrafts.value[back])
        assertNull(kept(vm, back))
    }

    // @feature:tasks.move
    @Test
    fun aCardClosedWhileItsTaskMovesStaysClosed() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        val ui = Chrome()
        val req = open(vm, id)
        ui.card = req
        val move = scope.launch { CardFollow(vm, ui, req.nonce).move(errands(vm)!!, null) }
        shadowOf(Looper.getMainLooper()).idle()
        ui.card = null
        ended(move)
        assertNull(ui.card)
    }

    /** What task [id]'s card opens its comment field with, as the core has it. */
    private fun kept(vm: AppViewModel, id: String): String? {
        val key = Route.Card(id).coreKey
        val card = { vm.screens.read(key)?.let { JSONObject(it) }?.takeIf { it.optJSONObject("row")?.optString("id") == id } }
        return vm.screens.watch(key) {}.use {
            until("the card") { card() != null }
            // Its draft is read once the card is shown, from each earlier ID in turn.
            runCatching { until("its draft", 2_000) { card()!!.optString("draft").isNotEmpty() } }
            card()!!.optString("draft").ifEmpty { null }
        }
    }

    // @feature:comments.draft
    // @feature:tasks.move
    @Test
    fun aCommentBegunBeforeTheAppWasEndedStaysWithATaskMovedFromItsList() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (before, id) = started()
        before.keepCommentDraft(id, "Oat or cow?", now = true)
        // (The core takes one thing after the other: once this one is there, the draft is stored.)
        val newest = before.addEnds.newest
        before.addTask("Bread", inbox = true)
        until("the draft stored") { before.addEnds.newest != newest }
        store.clear()

        // Moved from its list, not its card: only the core knows the draft.
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("ready again") { vm.states.value.phase == Phase.Ready && errands(vm) != null }
        // (The kept screens show before the account is open: only then is anything taken.)
        until("the account open") { vm.addTask("Eggs", inbox = true) }
        val inbox = vm.states.value.inboxId!!
        fun moved(from: String, to: String): String {
            val last = vm.undoToast.value?.undo ?: 0
            vm.moveTask(from, to)
            until("the move") { vm.undoToast.value.let { it != null && it.undo > last && it.to == to && it.task.isNotEmpty() } }
            return vm.undoToast.value!!.task
        }
        val there = moved(id, errands(vm)!!)
        assertNotEquals(id, there)
        assertEquals("Oat or cow?", kept(vm, there))
        val back = moved(there, inbox)
        assertNotEquals(there, back)
        assertEquals("Oat or cow?", kept(vm, back))

        // Sent: it doesn't come back from under an earlier ID, moved again neither.
        vm.addComment(back, "Oat or cow?")
        assertNull(kept(vm, moved(back, errands(vm)!!)))
    }

    /** Task [id]'s one comment, once it is as [right] says; null: until there's none. */
    private fun comment(vm: AppViewModel, id: String, right: ((CardComment) -> Boolean)?): CardComment? {
        val key = Route.Card(id).coreKey
        val card = { vm.screens.read(key)?.let { JSONObject(it) }?.takeIf { it.optJSONObject("row")?.optString("id") == id } }
        val now = { card()?.let { CardComments.parse(it).comments } }
        return vm.screens.watch(key) {}.use {
            until("the comment") { now()?.let { if (right == null) it.isEmpty() else it.singleOrNull()?.let(right) == true } == true }
            now()!!.singleOrNull()
        }
    }

    // @feature:comments.reply-edit-delete
    // @feature:tasks.move
    @Test
    fun aCommentSavedOrDeletedAsItsTaskMovesIsTheOneOnTheMovedTask() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        vm.addComment(id, "milk")
        val shown = comment(vm, id) { it.body == "milk" }!!
        // Moved elsewhere, not from its card: what's still on the screen is the comment as it was.
        vm.moveTask(id, errands(vm)!!)
        until("the move") { vm.undoToast.value?.task.orEmpty().isNotEmpty() }
        val there = vm.undoToast.value!!.task
        assertNotEquals(id, there)
        assertNotEquals(shown.id, comment(vm, there) { it.body == "milk" }!!.id)

        vm.editComment(id, shown, "oat milk", "milk")
        comment(vm, there) { it.body == "oat milk" }
        vm.deleteComment(id, shown)
        comment(vm, there, null)
        vm.undo(vm.undoToast.value!!)
        comment(vm, there) { it.body == "oat milk" }

        // One that's nowhere is said not to be found, never that it was deleted.
        vm.deleteComment(id, shown.copy(id = "nowhere", at = "2020-01-01T10:00:00.000Z"))
        until("that it wasn't found") { vm.undoToast.value?.kind == "commentGone" }
        comment(vm, there) { it.body == "oat milk" }

        // An edit that fails keeps what was typed.
        val nowhere = shown.copy(id = "nowhere", at = "2020-01-01T10:00:00.000Z")
        vm.editComment(id, nowhere, "soy milk", "milk")
        until("its text again") { vm.commentEdits.value["nowhere"]?.let { it.again > 0 } == true }
        assertEquals("soy milk", vm.commentEdits.value["nowhere"]!!.body)
        assertEquals("milk", vm.commentEdits.value["nowhere"]!!.was)
    }

    /** The id of the one task in [list], once it's there. */
    private fun onlyTaskIn(vm: AppViewModel, list: String): String {
        val key = Route.List(list).coreKey
        val rows = { vm.screens.read(key)?.let { JSONObject(it).optJSONArray("rows") } }
        return vm.screens.watch(key) {}.use {
            until("the task in its list") { rows()?.length() == 1 }
            rows()!!.getJSONObject(0).getJSONObject("task").getString("id")
        }
    }

    /** The ids task [id]'s card says it had before. */
    private fun former(vm: AppViewModel, id: String): List<String> {
        val key = Route.Card(id).coreKey
        val card = { vm.screens.read(key)?.let { JSONObject(it) }?.takeIf { it.optJSONObject("row")?.optString("id") == id } }
        return vm.screens.watch(key) {}.use {
            until("the card") { card() != null }
            CardComments.parse(card()!!).former
        }
    }

    // @feature:comments.add
    // @feature:tasks.move
    @Test
    fun aCardMovedByItsListOrAnUndoSaysWhereItsPickedFilesAre() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        assertEquals(emptyList<String>(), former(vm, id))
        val file = PickedFile("content://slow.test/a", "Tickets.pdf", 2_000, "application/pdf")
        vm.commentFiles.add(id, listOf(file))
        // From its list, not its card: nothing here takes the files along.
        vm.moveTask(id, errands(vm)!!)
        until("the move") { vm.undoToast.value.let { it != null && it.to == errands(vm) && it.task.isNotEmpty() } }
        val there = vm.undoToast.value!!.task
        assertNotEquals(id, there)
        assertEquals(listOf(id), former(vm, there))

        // Undone: one more id.
        vm.undoLatest()
        val back = onlyTaskIn(vm, vm.states.value.inboxId!!)
        assertNotEquals(there, back)
        val had = former(vm, back)
        assertEquals(there, had.first())
        had.forEach { vm.commentFiles.moved(it, back) }
        assertEquals(mapOf(back to listOf(file)), vm.commentFiles.pending.value.mapValues { it.value.files })
    }

    /** A deleted task's link opens it again: its card says it's in the trash until it's restored. */
    // @feature:history.trash-note
    @Test
    fun aDeletedTaskOpenedByItsLinkSaysItIsInTheTrashUntilRestored() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        val route = Route.Card(id)
        val key = route.coreKey
        vm.screens.watch(key) {}.use {
            fun trashed(): Boolean? = vm.screens.read(key)?.let { CardFacts.parse(JSONObject(it)).trashed }
            until("the card") { trashed() == false }
            var link: String? = null
            val copied = scope.launch { link = vm.links.share(vm.states.value.inboxId!!, id, null) }
            until("the link") { copied.isCompleted }
            vm.trash(id)
            until("the note") { trashed() == true }
            vm.openLink(link!!)
            until("the link's task") { vm.links.arrival.value?.task?.id == id }
            vm.restoreTask(id)
            until("the note gone") { trashed() == false }
            assertEquals(id, onlyTaskIn(vm, vm.states.value.inboxId!!))
        }
    }

    /** The card's Restore while the toast of its Delete forever still shows: the task stays, whether the restore is this phone's or synced. */
    // @feature:history.trash
    @Test
    fun aTaskRestoredWhileItsDeleteForeverWaitsStays() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            fun inTrash() = vm.screens.read(Route.Trash.coreKey)?.contains(id) == true
            for (here in listOf(true, false)) {
                deleted(vm, id) { vm.trash(id) }
                vm.purgeLater("taskPurged", id)
                val toast = vm.undoToast.value!!
                if (here) {
                    vm.restoreTask(id)
                    assertNull("nothing left to undo", vm.undoToast.value)
                    assertEquals(emptySet<String>(), vm.purging.value)
                } else {
                    BatchEvents.send(vm.screens, "restore", listOf(id))
                }
                // The toast's time is over, right after the restore.
                vm.undoGone(toast)
                until("the purge's end") { vm.purging.value.isEmpty() }
                until("out of the trash") { !inTrash() }
                settled(vm)
                assertEquals(id, onlyTaskIn(vm, vm.states.value.inboxId!!))
            }
        }
    }

    /** The same for a list and its task, taken out of an Empty trash whose other task still goes. */
    // @feature:history.trash
    @Test
    fun aListRestoredWhileTheTrashIsBeingEmptiedStaysAndTheRestGoes() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        val list = errands(vm)!!
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            fun trash() = vm.screens.read(Route.Trash.coreKey).orEmpty()
            deleted(vm, id) { vm.trash(id) }
            deleted(vm, list) { vm.trashList(list) }
            vm.emptyTrash(listOf(id), listOf(list))
            val toast = vm.undoToast.value!!
            vm.restoreList(Route.Trash, list)
            assertEquals("the other one can still be undone", toast, vm.undoToast.value)
            assertEquals(setOf(id), vm.purging.value)
            vm.undoGone(toast)
            until("the purge's end") { vm.purging.value.isEmpty() }
            until("an empty trash") { id !in trash() && list !in trash() }
            until("the list back") { errands(vm) == list }
        }
    }

    /** Restored out of an Empty trash and deleted for good again: that has its own Undo, which the first toast's end leaves alone. */
    // @feature:history.trash
    @Test
    fun aRestoredTasksNextDeleteForeverHasItsOwnUndo() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, id) = started()
        val list = errands(vm)!!
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            deleted(vm, id) { vm.trash(id) }
            deleted(vm, list) { vm.trashList(list) }
            vm.emptyTrash(listOf(id), listOf(list))
            val first = vm.undoToast.value!!
            vm.restoreTask(id)
            until("out of the trash") { vm.screens.read(Route.Trash.coreKey)?.contains(id) == false }
            // (Another device can put it back in the trash with the first toast still up; what's held back here doesn't depend on it.)
            vm.purgeLater("taskPurged", id)
            vm.undoGone(first)
            until("the list's end") { list !in vm.purging.value }
            assertEquals("still held back", setOf(id), vm.purging.value)
            vm.undo(vm.undoToast.value!!)
            assertEquals(emptySet<String>(), vm.purging.value)
        }
    }

    /** Its whole list is about to go for good: restored from its card, the task stays, and so does the list, in the trash. */
    // @feature:history.trash
    @Test
    fun aTaskRestoredWhileItsListsDeleteForeverWaitsStays() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, _) = started()
        val list = errands(vm)!!
        vm.open(list)
        val before = vm.addEnds.newest
        vm.addTask("Eggs")
        until("the list's task") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            deleted(vm, id) { vm.trash(id) }
            deleted(vm, list) { vm.trashList(list) }
            vm.purgeLater("listPurged", list)
            val toast = vm.undoToast.value!!
            vm.restoreTask(id, list)
            assertNull("nothing left to undo", vm.undoToast.value)
            vm.undoGone(toast)
            until("the task in the Inbox") { vm.undoToast.value?.kind == "restoredToInbox" }
            val there = vm.undoToast.value!!.task
            settled(vm)
            assertEquals("the list in the trash", true, vm.screens.read(Route.Trash.coreKey)?.contains(list))
            assertEquals("not in the trash", false, vm.screens.read(Route.Trash.coreKey)?.contains(there))
            assertEquals(listOf(id), former(vm, there))
        }
    }

    /** Its list is deleted: restored from its card, the task goes to the Inbox, the toast says so and the card goes on with it (Y4PC6e3H). */
    // @feature:history.trash
    // @feature:history.trash-note
    @Test
    fun aTaskRestoredFromADeletedListGoesToTheInboxAndItsCardWithIt() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, _) = started()
        val list = errands(vm)!!
        val inbox = vm.states.value.inboxId!!
        vm.open(list)
        val before = vm.addEnds.newest
        vm.addTask("Eggs")
        until("the list's task") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        vm.createList("Other", board = false, color = null, icon = null)
        val other = { vm.states.value.browse?.areas.orEmpty().flatMap { it.lists }.firstOrNull { it.name == "Other" }?.id }
        until("the other list") { other() != null }
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            deleted(vm, id) { vm.trash(id) }
            // Two lists' Undos: as many as the restore's is the tasks' second.
            other()!!.let { deleted(vm, it) { vm.trashList(it) } }
            deleted(vm, list) { vm.trashList(list) }
            val ui = Chrome()
            val req = CardRequest(TaskRow(id = id, title = "Eggs", done = false, listId = list), CardOrigin.None)
            ui.card = req
            val follow = CardFollow(vm, ui, req.nonce)
            ended(scope.launch { follow.restore(list) })

            val toast = vm.undoToast.value!!
            assertEquals("restoredToInbox", toast.kind)
            assertEquals(id to inbox, toast.from to toast.to)
            val now = ui.card!!
            assertEquals("the same card", req.nonce, now.nonce)
            assertEquals(toast.task to inbox, now.task!!.id to now.task!!.listId)
            assertNotEquals(id, now.task!!.id)
            assertFalse(follow.moving)
            assertEquals("the list in the trash", true, vm.screens.read(Route.Trash.coreKey)?.contains(list))

            // Undo: into the trash again, the Inbox's.
            vm.undo(toast)
            until("in the trash again") { vm.screens.read(Route.Trash.coreKey)?.contains(toast.task) == true }
        }
    }

    /** Its list is deleted: the task's link opens its card over the Inbox, as the list can't be shown (wSQVjkhz). */
    // @feature:views.url-links
    // @feature:history.trash-note
    @Test
    fun aLinkToATaskOfADeletedListOpensItOverTheInbox() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, _) = started()
        val list = errands(vm)!!
        vm.open(list)
        val before = vm.addEnds.newest
        vm.addTask("Eggs")
        until("the list's task") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        val open = { assertTrue(runBlocking { vm.links.open("https://app.ensydo.com/t/$id", fresh = false) }) }
        vm.screens.watch(Route.Trash.coreKey) {}.use {
            open()
            assertEquals("its list, while it's there", Route.List(list), vm.nav.current)
            deleted(vm, id) { vm.trash(id) }
            deleted(vm, list) { vm.trashList(list) }
            open()
            assertEquals(Route.Inbox, vm.nav.current)
            assertEquals("its card", id to list, vm.links.arrival.value?.task?.let { it.id to it.listId })
        }
    }

    /** What was sent before is written: a task added after it is there. */
    private fun settled(vm: AppViewModel) {
        val before = vm.addEnds.newest
        vm.addTask("Later", inbox = true)
        until("what was sent") { vm.addEnds.newest != before }
        val later = vm.addEnds.newest!!
        deleted(vm, later) { vm.trash(later) }
    }

    /** [delete] puts [id] in the (watched) trash; its own toast is up too, so it can't take the next one's place. */
    private fun deleted(vm: AppViewModel, id: String, delete: () -> Unit) {
        val before = vm.undoToast.value
        delete()
        until("$id in the trash") { vm.undoToast.value.let { it != null && it !== before } && vm.screens.read(Route.Trash.coreKey)?.contains(id) == true }
    }
}
