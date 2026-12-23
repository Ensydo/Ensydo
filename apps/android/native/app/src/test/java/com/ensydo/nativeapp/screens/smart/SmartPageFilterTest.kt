package com.ensydo.nativeapp.screens.smart

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.FilterPick
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.MutableSharedFlow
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
 * The page filter on Today, Upcoming and the views (6mdGTUh4): what's typed rides in the screen
 * key's look, as on a list, and is never kept with the view's look on the device; a task added
 * while it's on rides along until the filter changes.
 */
// @feature:views.page-filter
@RunWith(RobolectricTestRunner::class)
class SmartPageFilterTest {
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable { }
        }

        override fun read(key: String): String {
            val k = JSONObject(key)
            val options = """{"group":"list","sort":"due","dir":"asc","doneMode":"off","groupings":[],"sortings":[],"view":{"group":"list","sort":"due","dir":"asc"}}"""
            return when (k.getString("screen")) {
                "today" -> """{"screen":"today","today":"2026-12-16","options":$options,"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}"""
                "upcoming" -> """{"screen":"upcoming","today":"2026-12-16","options":$options,"pinned":[],"groups":[],"done":[]}"""
                else -> """{"screen":"view","view":${k.getJSONObject("view")},"name":null,"options":$options,"groups":[],"done":[]}"""
            }
        }

        val sent = CopyOnWriteArrayList<JSONObject>()
        override fun send(event: () -> JSONObject) { sent.add(event()) }
    }

    private class Mem(val looks: MutableMap<SmartView, ListLook> = mutableMapOf()) : SmartLookStore {
        val saved = CopyOnWriteArrayList<ListLook>()
        override fun look(view: SmartView) = looks[view] ?: ListLook()
        override fun saveLook(view: SmartView, look: ListLook) {
            saved.add(look)
            looks[view] = look
        }
    }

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

    private fun query(key: String): String? = JSONObject(key).optJSONObject("look")?.optJSONObject("filter")?.optString("query")

    /** The Tags sheet open: every tag is asked for, also of the next key (a tag tapped), until it closes. */
    // @feature:tags.filter
    @Test
    fun theOpenTagsSheetAsksForEveryTagAcrossLooks() {
        val screens = Fake()
        val vm = UpcomingViewModel(screens, looks = Mem(), io = Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        fun asked(look: ListLook) = screens.sent.filter { it.optString("event") == "window" && it.getJSONObject("key").toString() == JSONObject(Route.Upcoming.keyOf(look)).toString() }.map { it.getBoolean("allTags") }
        assertEquals(false, asked(ListLook()).first())
        vm.allTags(true)
        assertEquals(true, asked(ListLook()).last())
        vm.setFilter { it.withTag("work", FilterPick.In) }
        val picked = ListLook(filter = ListFilter(tags = mapOf("work" to FilterPick.In)))
        assertEquals(true, wait { asked(picked).firstOrNull() })
        vm.allTags(false)
        assertEquals(false, asked(picked).last())
    }

    @Test
    fun whatsTypedOnTodayRidesInItsKeyAndIsNeverKept() {
        val screens = Fake()
        val stored = ListLook(ViewConfig("due", "due", "asc"))
        val store = Mem(mutableMapOf(SmartView.Today to stored))
        val vm = TodayViewModel(screens, looks = store, io = Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }

        vm.setQuery("rpt")
        val typed = stored.copy(filter = ListFilter(query = "rpt"))
        wait { if (screens.watched.contains(Route.Today.keyOf(typed))) true else null }
        assertEquals("rpt", query(Route.Today.keyOf(typed)))
        assertEquals(typed, vm.look.value)
        // A View options choice keeps it, and what's kept on the device is without it.
        vm.cycleDone()
        wait { if (store.saved.isNotEmpty()) true else null }
        assertNull(store.looks[SmartView.Today]?.filter)
        assertEquals("rpt", vm.look.value?.filter?.query)
        // Emptied: out of the key.
        vm.setQuery("")
        assertNull(vm.look.value?.filter)
    }

    @Test
    fun upcomingTheViewsATagAndASavedFilterTakeItToo() {
        val screens = Fake()
        val store = Mem()
        val upcoming = UpcomingViewModel(screens, store, Dispatchers.Default)
        val anytime = ViewPageViewModel(screens, Route.View(Route.ViewKind.Anytime)::keyOf, KeptLook(store, SmartView.Anytime), Dispatchers.Default)
        val tag = ViewPageViewModel(screens, requireNotNull(Route.Tag("work").coreKey))
        val saved = ViewPageViewModel(screens, Route.Filter("f1").coreKey)
        for (vm in listOf(anytime, tag, saved)) runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        runBlocking { withTimeout(5_000) { upcoming.state.first { it is ScreenState.Ready } } }

        upcoming.setQuery("a")
        anytime.setQuery("b")
        tag.setQuery("c")
        saved.setQuery("d")
        val typed = { q: String -> ListLook(filter = ListFilter(query = q)) }
        wait { if (screens.watched.contains(Route.Upcoming.keyOf(typed("a")))) true else null }
        wait { if (screens.watched.contains(Route.View(Route.ViewKind.Anytime).keyOf(typed("b")))) true else null }
        val tagKey = wait { screens.watched.firstOrNull { query(it) == "c" } }
        assertEquals("work", JSONObject(tagKey).getJSONObject("view").getString("tag"))
        val savedKey = wait { screens.watched.firstOrNull { query(it) == "d" } }
        assertEquals("f1", JSONObject(savedKey).getJSONObject("view").getString("id"))
        assertEquals(emptyList<ListLook>(), store.saved.toList())
    }

    // A filter field brought back after the process died types before the look is read: that
    // text still filters.
    @Test
    fun whatsTypedBeforeTheLookIsReadStillFilters() {
        val gate = java.util.concurrent.CountDownLatch(1)
        val pool = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            pool.execute { gate.await() }
            val screens = Fake()
            val vm = TodayViewModel(screens, looks = Mem(), io = pool.asCoroutineDispatcher())
            vm.setQuery("rpt")
            gate.countDown()
            wait { if (screens.watched.contains(Route.Today.keyOf(ListLook(filter = ListFilter(query = "rpt"))))) true else null }
        } finally {
            pool.shutdownNow()
        }
    }

    @Test
    fun aTaskAddedWhileFilteringRidesAlongUntilTheQueryChanges() {
        val screens = Fake()
        val adds = MutableSharedFlow<String>(extraBufferCapacity = 4)
        val vm = TodayViewModel(screens, looks = Mem(), io = Dispatchers.Default, tasksAdded = adds)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        wait { if (adds.subscriptionCount.value > 0) true else null }

        // No filter: nothing to keep.
        adds.tryEmit("a")
        Thread.sleep(50)
        assertEquals(ListLook(), vm.look.value)

        vm.setQuery("rpt")
        adds.tryEmit("b")
        val kept = ListLook(filter = ListFilter(query = "rpt", added = setOf("b")))
        wait { if (screens.watched.contains(Route.Today.keyOf(kept))) true else null }
        assertEquals("b", JSONObject(Route.Today.keyOf(kept)).getJSONObject("look").getJSONObject("filter").getJSONArray("added").getString(0))

        vm.setQuery("rp")
        assertEquals(ListFilter(query = "rp"), vm.look.value?.filter)
    }

    // @feature:tags.filter
    @Test
    fun theChipsRideInTheKeyForTheSessionAndResetLetsThemGo() {
        val screens = Fake()
        val store = Mem()
        val vm = TodayViewModel(screens, looks = store, io = Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        vm.setQuery("rpt")
        vm.setFilter { it.withTag("work", FilterPick.In).withAssignee("u1", FilterPick.Out) }
        val filter = ListFilter(mapOf("work" to FilterPick.In), mapOf("u1" to FilterPick.Out), query = "rpt")
        wait { if (screens.watched.contains(Route.Today.keyOf(ListLook(filter = filter)))) true else null }
        vm.cycleDone()
        wait { if (store.saved.isNotEmpty()) true else null }
        assertNull(store.looks[SmartView.Today]?.filter)
        assertEquals(filter, vm.look.value?.filter)
        // Reset: the chips go and Completed is off; what's typed stays.
        vm.resetFilter()
        assertEquals(ListFilter(query = "rpt"), vm.look.value?.filter)
        assertEquals(DoneMode.Off, vm.look.value?.doneMode)
    }
}
