package com.ensydo.nativeapp.ui

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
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
        scope.cancel()
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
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
        // What was being written goes along.
        assertEquals("Oat or cow?", vm.commentDrafts.value[now.task!!.id])
        assertEquals("", vm.commentDrafts.value[id])

        // And back again, from the menu still open.
        ended(scope.launch { follow.move(vm.states.value.inboxId!!, null) })
        assertEquals(vm.states.value.inboxId, ui.card!!.task!!.listId)
        assertEquals(req.nonce, ui.card!!.nonce)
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
}
