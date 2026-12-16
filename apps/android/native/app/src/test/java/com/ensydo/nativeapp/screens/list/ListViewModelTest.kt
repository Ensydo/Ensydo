package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(RobolectricTestRunner::class)
class ListViewModelTest {
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()
        val closed = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable { closed.add(key) }
        }

        override fun read(key: String): String {
            val showDone = JSONObject(key).optJSONObject("look")?.optBoolean("showDone") == true
            return """{"screen":"list","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc","doneMode":"${if (showDone) "inline" else "off"}",""" +
                """"groupings":[],"sortings":[]},"sections":[],"rows":[],"groups":[],"done":[],"doneSubtasks":0}"""
        }

        override fun send(event: () -> JSONObject) = Unit
    }

    private class Mem(var look: ListLook = ListLook(), var foldedKeys: Set<String> = emptySet()) : ListStore {
        override fun look(listId: String) = look
        override fun saveLook(listId: String, look: ListLook) { this.look = look }
        override fun folded() = foldedKeys
        override fun saveFolded(keys: Set<String>) { foldedKeys = keys }
    }

    private fun <T> wait(check: () -> T?): T = runBlocking {
        withTimeout(5_000) {
            var v = check()
            while (v == null) { kotlinx.coroutines.delay(10); v = check() }
            v
        }
    }

    @Test
    fun theStoredLookIsInTheKeyAndANewLookReKeys() {
        val screens = Fake()
        val store = Mem(ListLook(showDone = false))
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        assertEquals(listKey("l", ListLook(showDone = false)), screens.watched.first())

        vm.cycleDone()
        val inline = ListLook(showDone = true, doneSection = false)
        wait { if (screens.watched.contains(listKey("l", inline))) true else null }
        // The old key is hidden; the model follows the new one; the look is kept on the device.
        wait { if (screens.closed.contains(listKey("l", ListLook(showDone = false)))) true else null }
        val ready = runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready && it.model.options.doneMode == DoneMode.Inline } } }
        assertTrue(ready is ScreenState.Ready)
        wait { if (store.look == inline) true else null }
    }

    @Test
    fun foldingIsKeptOnTheDevice() {
        val store = Mem(foldedKeys = setOf("s1"))
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        assertEquals(setOf("s1"), wait { vm.folded.value.takeIf { it.isNotEmpty() } })
        vm.toggleFold("s2")
        vm.toggleFold("s1")
        wait { if (store.foldedKeys == setOf("s2")) true else null }
        assertEquals(setOf("s2"), vm.folded.value)
    }

    @Test
    fun theViewOptionsWriteTheFullConfig() {
        val store = Mem()
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        wait { vm.look.value }
        vm.setView(ViewConfig("due", "due", "desc"))
        wait { if (store.look.view == ViewConfig("due", "due", "desc")) true else null }
    }

    @Test
    fun quickTapsOnTheCompletedChipStillGoRound() {
        val store = Mem()
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        wait { vm.look.value }
        vm.cycleDone()
        vm.cycleDone()
        wait { if (store.look == ListLook(showDone = true, doneSection = true)) true else null }
        vm.cycleDone()
        wait { if (store.look.showDone == false) true else null }
    }
}
