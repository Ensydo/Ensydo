package com.ensydo.nativeapp.screens.onboarding

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** What Get started tells the core of a local profile, and what it keeps of its backup and Other devices steps. */
// @feature:onboarding.get-started
@RunWith(RobolectricTestRunner::class)
class GetStartedLocalTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val keys = CopyOnWriteArrayList<JSONObject>()
    private val sent = CopyOnWriteArrayList<JSONObject>()
    private val toasts = CopyOnWriteArrayList<String>()
    private val local = MutableStateFlow(true)
    private val backupsOn = MutableStateFlow<Boolean?>(null)
    private val store = ViewModelStore()

    private val screens = object : ScreenSource {
        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys += JSONObject(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String) =
            """{"screen":"start","steps":[{"id":"task","state":"done"},{"id":"backup","state":"open"}],"done":1,"open":1,"hidden":false,"begun":true,"shown":true,"card":"backup","netDue":true,"tasks":12,"fresh":[],"blocked":false,"dateTask":null}"""

        override fun send(event: () -> JSONObject) {
            sent += event()
        }
    }

    private fun open() = GetStartedViewModel(app, screens, local, MutableStateFlow(false), StartHost({ toasts += it }, {}), backupsOn = backupsOn)
        .also { store.put("start-${System.nanoTime()}", it) }

    @After
    fun done() {
        store.clear()
        GetStartedViewModel.forgetSynced(app)
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    @Test
    fun nothingIsAskedUntilItsKnownWhetherBackupsAreOn() {
        GetStartedViewModel.localStarted(app)
        open()
        Thread.sleep(200)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(keys.isEmpty())
        backupsOn.value = false
        until("the core asked") { keys.isNotEmpty() }
        val key = keys.last()
        assertTrue(key.getBoolean("local") && key.getBoolean("sync") && key.getBoolean("firstSession"))
        assertFalse(key.getBoolean("backups"))
        assertTrue(key.getJSONArray("offers").toString().let { "devices" in it && "backup" in it })
        backupsOn.value = true
        until("backups on") { keys.last().getBoolean("backups") }
    }

    @Test
    fun laterKeepsHowManyTasksThereWereForTheNextStartToo() {
        backupsOn.value = false
        val vm = open()
        until("the model") { vm.model.value != null }
        // From before the start was kept: neither when, nor a first session.
        assertFalse(keys.last().has("since") || keys.last().getBoolean("firstSession") || keys.last().has("laterAt"))
        vm.later()
        until("held") { keys.last().optLong("laterAt") == 12L }
        assertEquals(listOf("startLater"), toasts)
        store.clear()
        keys.clear()
        open()
        until("held at the next start") { keys.isNotEmpty() }
        assertEquals(12L, keys.last().getLong("laterAt"))
        assertTrue(keys.last().getBoolean("netShown"))
        // The profile gone: the next one is asked afresh. (The start before ends first: it asks
        // once more, with its Later, when it has read what the phone allows.)
        store.clear()
        GetStartedViewModel.forgetSynced(app)
        keys.clear()
        open()
        until("asked afresh, without the Later") { keys.lastOrNull()?.has("laterAt") == false }
    }

    @Test
    fun theSafetyNetStaysForThisStartAndIsntDueAtTheNext() {
        backupsOn.value = false
        val vm = open()
        until("the model") { vm.model.value?.netDue == true }
        vm.sawNet()
        assertFalse(keys.last().getBoolean("netShown"))
        store.clear()
        keys.clear()
        open()
        until("the next start") { keys.isNotEmpty() }
        assertTrue(keys.last().getBoolean("netShown"))
    }

    @Test
    fun justThisDeviceAnswersTheOtherDevicesStep() {
        backupsOn.value = false
        open().onlyHere()
        assertEquals("startDone", sent.single().getString("event"))
        assertEquals("""["devices"]""", sent.single().getJSONArray("ids").toString())
    }
}
