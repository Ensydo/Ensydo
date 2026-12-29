package com.ensydo.nativeapp.ui

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.notes.NotesDraft
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The card's checklist button on notes that got a line since the card read them, on the real core (`-PrustLib`, skipped without it). */
@RunWith(RobolectricTestRunner::class)
class ChecklistToggleRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
    }

    @After
    fun done() {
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

    // The button wrote the notes as the card had them, and the line was gone for everybody (xPVCgqqw).
    // @feature:tasks.checklist-mode
    @Test
    fun aLineThatCameInSinceTheCardReadItsNotesStays() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        val before = vm.addEnds.newest
        vm.addTask("Shop", inbox = true)
        until("the task") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        val inbox = vm.states.value.inboxId!!
        val key = Route.Card(id).coreKey
        vm.screens.watch(key) {}.use {
            val card = { vm.screens.read(key)?.let { JSONObject(it) }?.takeIf { it.optJSONObject("row")?.optString("id") == id } }
            val body = { card()?.optString("body") }
            vm.setBody(id, "Milk", inbox, was = "")
            until("the notes") { body() == "Milk" }
            // The card has them, and something is typed in it.
            val notes = NotesDraft()
            notes.take("Milk")
            notes.typed("Milk, two")
            // Another device's line, which the card hasn't read.
            vm.setBody(id, "Milk\nBread", inbox, was = "Milk")
            until("the other line") { body() == "Milk\nBread" }

            val md = notes.handOver()
            vm.checklist(id, ChecklistTap.Mode(on = true, body = md, was = notes.from))
            until("a checklist") { card()?.optBoolean("checklistMode") == true }
            assertEquals("Milk, two\nBread", body())
        }
    }
}
