package com.ensydo.nativeapp.ui

import android.app.Application
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.CardModel
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.Shadows.shadowOf

/**
 * The open card of a task in the trash whose list is still there: restored, it stays the same task,
 * and nothing is said ([CardFollow.restore]), on the real core (`-PrustLib`, skipped without it).
 * The deleted list's: CardFollowRealCoreTest.
 */
class CardRestoreRealCoreTest : NotesComposeTest() {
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

    private fun until(what: String, ms: Long = 20_000, done: () -> Boolean) {
        val end = System.currentTimeMillis() + ms
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            rule.waitForIdle()
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    // @feature:history.trash-note
    @Test
    fun aTaskRestoredInItsOwnListKeepsItsCardAndIsDoneAtOnce() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        val before = vm.addEnds.newest
        vm.addTask("Eggs", inbox = true)
        until("the task") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        val inbox = vm.states.value.inboxId!!
        val key = Route.Card(id).coreKey
        val read = { vm.screens.read(key)?.let { CardModel.parse(JSONObject(it)) } }

        val ui = Chrome()
        val req = CardRequest(TaskRow(id = id, title = "Eggs", done = false, listId = inbox), CardOrigin.None)
        ui.card = req
        val follow = CardFollow(vm, ui, req.nonce)
        var card by mutableStateOf<CardModel?>(null)
        rule.setContent { follow.held(card) }
        vm.screens.watch(key) {}.use {
            vm.trash(id)
            until("in the trash") { card = read(); card?.facts?.trashed == true }
            // Its Restore is only there once the card is drawn as in the trash.
            rule.waitForIdle()

            val job = scope.launch { follow.restore(inbox) }
            // Well before the wait for a toast that doesn't come is over (5 s).
            until("the restore's end", 4_000) { card = read(); job.isCompleted }
            assertEquals(false, card?.facts?.trashed)
            assertEquals("the same card and task", req.nonce to id, ui.card!!.nonce to ui.card!!.task!!.id)
            assertFalse(follow.moving)
            assertFalse("nothing said", vm.undoToast.value?.kind == "restoredToInbox")
        }
    }
}
