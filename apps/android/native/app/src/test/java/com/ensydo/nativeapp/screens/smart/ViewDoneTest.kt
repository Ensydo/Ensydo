package com.ensydo.nativeapp.screens.smart

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A tag's and a saved filter's Completed choice is each one's own on this device, as the web's
 * `ensydo:view-done` keeps it (`tag:<tag>`, `filter:<id>`), while their View options and layout
 * stay one for every tag or filter; one not chosen yet starts as the web's (off, in a section).
 */
// @feature:views.completed-toggle
@RunWith(RobolectricTestRunner::class)
class ViewDoneTest {
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String {
            val view = JSONObject(key).getJSONObject("view")
            val options = """{"group":"none","sort":"due","dir":"asc","doneMode":"off","groupings":[],"sortings":[],"view":{"group":"none","sort":"due","dir":"asc"}}"""
            return """{"screen":"view","view":$view,"name":null,"options":$options,"groups":[],"done":[],"offersDone":true}"""
        }

        override fun send(event: () -> JSONObject) {}
    }

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun tag(name: String, screens: Fake = Fake()) =
        ViewPageViewModel(screens, Route.Tag(name)::keyOf, KeptLook(PrefsSmartLookStore(context), SmartView.Tag, doneKey(tag = name)), Dispatchers.Default)

    private fun lookOf(vm: ViewPageViewModel): ListLook = runBlocking { withTimeout(5_000) { vm.look.first { it != null } } }!!

    private fun <T> wait(check: () -> T?): T = runBlocking {
        withTimeout(5_000) {
            var v = check()
            while (v == null) {
                kotlinx.coroutines.delay(10)
                v = check()
            }
            v
        }
    }

    @Test
    fun theKeyIsTheWebs() {
        assertEquals("tag:work", doneKey(tag = "Work"))
        // As the core compares tags: composed (NFC) and lower case.
        assertEquals("tag:caf\u00e9", doneKey(tag = "Cafe\u0301"))
        assertEquals("filter:f1", doneKey(filterId = "f1"))
    }

    @Test
    fun eachTagKeepsItsOwnCompletedChoice() {
        val store = PrefsSmartLookStore(context)
        val work = tag("work")
        runBlocking { withTimeout(5_000) { work.state.first { it is ScreenState.Ready } } }
        work.setDoneMode(DoneMode.Section)
        work.setView(ViewConfig("priority", "due", "asc"))
        wait { store.done("tag:work")?.takeIf { it.doneMode == DoneMode.Section } }
        wait { store.look(SmartView.Tag).view?.takeIf { it.group == "priority" } }
        // Kept as the web keeps it, and not on every tag's shared look.
        val kept = JSONObject(requireNotNull(context.getSharedPreferences("view-done", Context.MODE_PRIVATE).getString("tag:work", null)))
        assertEquals(true, kept.getBoolean("showDone"))
        assertEquals(true, kept.getBoolean("doneSection"))
        assertNull(store.look(SmartView.Tag).showDone)

        // Another tag: its own (none yet), the View options shared.
        val home = lookOf(tag("home"))
        assertEquals(DoneMode.Off, home.doneMode)
        assertEquals("priority", home.view?.group)
        // The same tag again, written another way: the choice it made.
        val screens = Fake()
        val again = lookOf(tag("Work", screens))
        assertEquals(DoneMode.Section, again.doneMode)
        wait { screens.watched.firstOrNull { JSONObject(it).optJSONObject("look")?.optBoolean("doneSection") == true } }
    }

    @Test
    fun aSavedFiltersChoiceIsItsOwn() {
        val store = PrefsSmartLookStore(context)
        fun filter(id: String) = ViewPageViewModel(Fake(), { SmartView.Filter.key(it, id) }, KeptLook(store, SmartView.Filter, doneKey(filterId = id)), Dispatchers.Default)
        val f1 = filter("f1")
        lookOf(f1)
        f1.cycleDone()
        wait { store.done("filter:f1")?.takeIf { it.doneMode == DoneMode.Inline } }
        assertEquals(DoneMode.Off, lookOf(filter("f2")).doneMode)
        assertEquals(DoneMode.Inline, lookOf(filter("f1")).doneMode)
    }

    @Test
    fun aTagNotChosenYetStartsAsTheWebsOffInASection() {
        val store = PrefsSmartLookStore(context)
        // What this device kept on every tag's shared look before each had its own: not the start.
        store.saveLook(SmartView.Tag, ListLook(showDone = true, doneSection = false))
        val errands = tag("errands")
        val look = lookOf(errands)
        assertEquals(false, look.showDone)
        assertEquals(true, look.doneSection)
        // The chip's next stop from there is the web's: shown among the open ones.
        errands.cycleDone()
        wait { store.done("tag:errands")?.takeIf { it.doneMode == DoneMode.Inline } }
        // The shared look keeps no Completed choice of its own.
        wait { store.look(SmartView.Tag).takeIf { it.showDone == null && it.doneSection == null } }
    }

    @Test
    fun quickChangesKeepTheLastOne() {
        val store = PrefsSmartLookStore(context)
        val work = tag("chores")
        lookOf(work)
        // Off → Inline → Section, each written on the side: the last one stays. Section comes up
        // once only, so once it's there an earlier write landing late would still show below.
        repeat(2) { work.cycleDone() }
        wait { store.done("tag:chores")?.takeIf { it.doneMode == DoneMode.Section } }
        Thread.sleep(200)
        assertEquals(DoneMode.Section, store.done("tag:chores")?.doneMode)
        assertEquals(DoneMode.Section, lookOf(tag("chores")).doneMode)
    }
}
