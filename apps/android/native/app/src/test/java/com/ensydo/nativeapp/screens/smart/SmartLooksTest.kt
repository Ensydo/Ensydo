package com.ensydo.nativeapp.screens.smart

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.DoneMode
import com.ensydo.nativeapp.screens.list.ListFilter
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.screens.list.ViewConfig
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.screens.upcoming.UpcomingViewModel
import com.ensydo.nativeapp.screens.view.ViewPageViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A smart view's look on this device (4jaNp1Lu): kept per view, never synced, sent in the
 * view's screen key (omitted while empty), and a new look re-keys the screen.
 */
// @feature:views.options
@RunWith(RobolectricTestRunner::class)
class SmartLooksTest {
    private class Fake(private val model: (JSONObject) -> String) : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()
        val closed = CopyOnWriteArrayList<String>()
        val sent = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable { closed.add(key) }
        }

        override fun read(key: String): String = model(JSONObject(key))

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private class Mem(val looks: MutableMap<SmartView, ListLook> = mutableMapOf()) : SmartLookStore {
        override fun look(view: SmartView) = looks[view] ?: ListLook()
        override fun saveLook(view: SmartView, look: ListLook) {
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

    /** The core's options for a key's look: its view (or the defaults), its Completed choice. */
    private fun options(key: JSONObject, group: String, sort: String): String {
        val look = key.optJSONObject("look")
        val view = look?.optJSONObject("view") ?: JSONObject().put("group", group).put("sort", sort).put("dir", "asc")
        val done = when {
            look?.optBoolean("showDone") != true -> "off"
            look.optBoolean("doneSection") -> "section"
            else -> "inline"
        }
        return JSONObject(view.toString()).put("doneMode", done).put("groupings", org.json.JSONArray()).put("sortings", org.json.JSONArray())
            .put("view", view).toString()
    }

    private fun today(key: JSONObject) =
        """{"screen":"today","today":"2026-12-16","options":${options(key, "list", "due")},"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}"""

    @Test
    fun anEmptyLookIsLeftOutOfEachViewsKey() {
        assertEquals("""{"screen":"today"}""", SmartView.Today.key(ListLook()))
        assertEquals("""{"screen":"upcoming"}""", SmartView.Upcoming.key(ListLook()))
        assertEquals("""{"screen":"view","view":{"kind":"anytime"}}""", SmartView.Anytime.key(ListLook()))
        assertEquals("""{"screen":"view","view":{"kind":"someday"}}""", SmartView.Someday.key(ListLook()))
        assertEquals("""{"screen":"view","view":{"kind":"assigned"}}""", SmartView.Assigned.key(ListLook()))
        assertEquals(Route.Today.coreKey, Route.Today.keyOf(ListLook()))
        assertEquals(Route.Upcoming.coreKey, Route.Upcoming.keyOf(ListLook()))
        assertEquals(Route.View(Route.ViewKind.Someday).coreKey, Route.View(Route.ViewKind.Someday).keyOf(ListLook()))
    }

    @Test
    fun theLookTravelsInTheKeyAsTheCoreReadsIt() {
        val look = ListLook(ViewConfig("priority", "title", "desc", overdue = "bottom"), showDone = true, doneSection = true)
        val key = JSONObject(SmartView.Today.key(look))
        assertEquals("today", key.getString("screen"))
        val sent = key.getJSONObject("look")
        assertEquals(ViewConfig("priority", "title", "desc", overdue = "bottom"), ViewConfig.fromJson(sent.getJSONObject("view")))
        assertTrue(sent.getBoolean("showDone"))
        assertTrue(sent.getBoolean("doneSection"))
        val anytime = JSONObject(SmartView.Anytime.key(ListLook(showDone = true)))
        assertEquals("anytime", anytime.getJSONObject("view").getString("kind"))
        assertTrue(anytime.getJSONObject("look").getBoolean("showDone"))
    }

    @Test
    fun eachViewsLookIsKeptOnTheDeviceAlone() {
        val context: Context = ApplicationProvider.getApplicationContext()
        val store = PrefsSmartLookStore(context)
        val today = ListLook(ViewConfig("due", "priority", "asc", overdue = "top"), showDone = true, doneSection = false)
        store.saveLook(SmartView.Today, today)
        store.saveLook(SmartView.Someday, ListLook(ViewConfig("tag", "title", "asc")))
        assertEquals(today, PrefsSmartLookStore(context).look(SmartView.Today))
        assertEquals(ListLook(ViewConfig("tag", "title", "asc")), PrefsSmartLookStore(context).look(SmartView.Someday))
        assertEquals(ListLook(), PrefsSmartLookStore(context).look(SmartView.Upcoming))
        // Only what a smart view's look holds is kept: its layout too (Sk7dTdLv), not a list's filter or defaults.
        store.saveLook(SmartView.Anytime, ListLook(showDone = true, layout = "board", filter = ListFilter(), defaultView = ViewConfig("none", "manual", "asc")))
        assertEquals(ListLook(showDone = true, layout = "board"), store.look(SmartView.Anytime))
        // Every tag's view shares one look (the web's by kind).
        store.saveLook(SmartView.Tag, ListLook(layout = "board"))
        assertEquals(ListLook(layout = "board"), PrefsSmartLookStore(context).look(SmartView.Tag))
        // A board's own column width is kept (xzcBUHPB); the device's is the lists' (Use for new lists), read with the look.
        store.saveLook(SmartView.Upcoming, ListLook(layout = "board", columnWidth = 480, defaultColumnWidth = 300))
        assertEquals(ListLook(layout = "board", columnWidth = 480), PrefsSmartLookStore(context).look(SmartView.Upcoming))
        PrefsListStore(context).saveDefaultColumnWidth(360)
        assertEquals(ListLook(layout = "board", columnWidth = 480, defaultColumnWidth = 360), PrefsSmartLookStore(context).look(SmartView.Upcoming))
        assertEquals(ListLook(defaultColumnWidth = 360), PrefsSmartLookStore(context).look(SmartView.Assigned))
        // Reset to nothing: gone from the device.
        store.saveLook(SmartView.Today, ListLook())
        assertEquals(ListLook(defaultColumnWidth = 360), store.look(SmartView.Today))
    }

    @Test
    fun todaysStoredLookIsInItsKeyAndAChoiceReKeysAndIsKept() {
        val screens = Fake(::today)
        val stored = ListLook(ViewConfig("due", "due", "asc"))
        val store = Mem(mutableMapOf(SmartView.Today to stored))
        val vm = TodayViewModel(screens, looks = store, io = Dispatchers.Default)
        val first = runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } } as ScreenState.Ready
        assertEquals(SmartView.Today.key(stored), screens.watched.first())
        assertEquals("due", first.model.options.group)
        // The window is asked of the key before it's shown.
        assertEquals(JSONObject(SmartView.Today.key(stored)).toString(), screens.sent.first().getJSONObject("key").toString())

        // Overdue at the bottom: a new key, the old one let go, the model follows, the look kept.
        val bottom = ListLook(ViewConfig("due", "due", "asc", overdue = "bottom"))
        vm.setView(bottom.view)
        wait { if (screens.watched.contains(SmartView.Today.key(bottom))) true else null }
        wait { if (screens.closed.contains(SmartView.Today.key(stored))) true else null }
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready && it.model.options.view.overdue == "bottom" } } }
        wait { if (store.looks[SmartView.Today] == bottom) true else null }

        // The Completed chip goes round, Reset clears the view (the core's defaults apply).
        vm.cycleDone()
        wait { if (store.looks[SmartView.Today]?.doneMode == DoneMode.Inline) true else null }
        vm.setView(null)
        wait { if (store.looks[SmartView.Today] == ListLook(showDone = true, doneSection = false)) true else null }
        val reset = runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready && it.model.options.group == "list" } } } as ScreenState.Ready
        assertEquals(DoneMode.Inline, reset.model.options.doneMode)
    }

    @Test
    fun upcomingAndTheViewsKeepTheirOwnLooks() {
        val screens = Fake { key ->
            when (key.getString("screen")) {
                "upcoming" -> """{"screen":"upcoming","today":"2026-12-16","options":${options(key, "due", "due")},"pinned":[],"groups":[],"done":[]}"""
                else -> """{"screen":"view","view":{"kind":"someday"},"name":null,"options":${options(key, "list", "manual")},"groups":[],"done":[],"offersDone":true}"""
            }
        }
        val store = Mem()
        val upcoming = UpcomingViewModel(screens, store, Dispatchers.Default)
        val someday = ViewPageViewModel(screens, Route.View(Route.ViewKind.Someday)::keyOf, KeptLook(store, SmartView.Someday), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { upcoming.state.first { it is ScreenState.Ready } } }
        runBlocking { withTimeout(5_000) { someday.state.first { it is ScreenState.Ready } } }
        upcoming.setView(ViewConfig("priority", "due", "asc"))
        someday.setView(ViewConfig("tag", "title", "asc"))
        wait { if (store.looks[SmartView.Upcoming]?.view?.group == "priority") true else null }
        wait { if (store.looks[SmartView.Someday]?.view?.group == "tag") true else null }
        val u = runBlocking { withTimeout(5_000) { upcoming.state.first { it is ScreenState.Ready && it.model.options.group == "priority" } } }
        val s = runBlocking { withTimeout(5_000) { someday.state.first { it is ScreenState.Ready && it.model.options.group == "tag" } } }
        assertTrue(u is ScreenState.Ready && s is ScreenState.Ready)
        assertTrue(screens.watched.contains(SmartView.Upcoming.key(ListLook(ViewConfig("priority", "due", "asc")))))
        assertFalse(store.looks.containsKey(SmartView.Anytime))
    }

    @Test
    fun aTagsViewHasAKeyOfItsOwnAndNoLook() {
        val key = requireNotNull(Route.Tag("work").coreKey)
        val screens = Fake { """{"screen":"view","view":{"kind":"tag","tag":"work"},"name":null,"options":${options(it, "none", "due")},"groups":[],"done":[]}""" }
        val vm = ViewPageViewModel(screens, key)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        assertEquals(listOf(key), screens.watched.toList())
    }

    // @feature:views.smart-board
    @Test
    fun aBoardsKeyNamesTheViewAndCarriesTheLookWithoutItsLayout() {
        assertEquals("""{"screen":"smartBoard","of":{"kind":"today"}}""", SmartView.Today.boardKey(ListLook(layout = "board")))
        assertEquals("""{"screen":"smartBoard","of":{"kind":"upcoming"}}""", SmartView.Upcoming.boardKey(ListLook()))
        assertEquals(
            """{"screen":"smartBoard","of":{"kind":"view","view":{"kind":"someday"}}}""",
            SmartView.Someday.boardKey(ListLook(layout = "board")),
        )
        val tag = JSONObject(SmartView.Tag.boardKey(ListLook(ViewConfig("priority", "due", "asc"), showDone = true, layout = "board"), "work"))
        assertEquals("""{"kind":"view","view":{"kind":"tag","tag":"work"}}""", tag.getJSONObject("of").toString())
        assertEquals("priority", tag.getJSONObject("look").getJSONObject("view").getString("group"))
        assertFalse(tag.getJSONObject("look").has("layout"))
        assertEquals(Route.Tag("work").coreKey, SmartView.Tag.key(ListLook(), "work"))
        // A saved filter's: its id, one look for every filter.
        val filter = JSONObject(SmartView.Filter.boardKey(ListLook(layout = "board"), "f1"))
        assertEquals("""{"kind":"view","view":{"kind":"filter","id":"f1"}}""", filter.getJSONObject("of").toString())
        assertEquals(Route.Filter("f1").coreKey, SmartView.Filter.key(ListLook(), "f1"))
        val grouped = JSONObject(SmartView.Filter.key(ListLook(ViewConfig("tag", "due", "asc")), "f1"))
        assertEquals("tag", grouped.getJSONObject("look").getJSONObject("view").getString("group"))
    }

    // @feature:views.smart-board
    @Test
    fun todayAsABoardWatchesTheBoardsKeyAndBackToTheList() {
        val board = """{"screen":"smartBoard","of":{"kind":"today"},"today":"2026-12-16","options":${options(JSONObject(), "list", "due")},"columns":[],"doneCount":3,"offersDone":true,"routines":[]}"""
        val screens = Fake { key -> if (key.getString("screen") == "smartBoard") board else today(key) }
        val store = Mem(mutableMapOf(SmartView.Today to ListLook(layout = "board")))
        val vm = TodayViewModel(screens, looks = store, io = Dispatchers.Default)
        // Boards not offered (the developer switch off): the list's key, though the look says board.
        wait { if (screens.watched.contains(SmartView.Today.key(ListLook(layout = "board")))) true else null }
        assertFalse(vm.showsBoard.value)
        screens.watched.clear()
        vm.allowBoard(true)
        // Kept as a board: the board's key is watched, not the list's.
        val first = runBlocking { withTimeout(5_000) { vm.board.first { it is ScreenState.Ready } } } as ScreenState.Ready
        assertEquals(3, first.model.doneCount)
        assertEquals("2026-12-16", first.model.today)
        assertEquals(listOf(SmartView.Today.boardKey(ListLook())), screens.watched.toList())
        assertTrue(vm.showsBoard.value)
        // The Completed chip: in the columns, kept with the layout.
        vm.showDone(true)
        wait { if (store.looks[SmartView.Today] == ListLook(showDone = true, layout = "board")) true else null }
        wait { if (screens.watched.contains(SmartView.Today.boardKey(ListLook(showDone = true)))) true else null }
        // Back to the list: the board let go, the list's key watched, the layout forgotten.
        vm.setLayout("list")
        wait { if (screens.watched.contains(SmartView.Today.key(ListLook(showDone = true)))) true else null }
        wait { if (screens.closed.contains(SmartView.Today.boardKey(ListLook(showDone = true)))) true else null }
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        wait { if (store.looks[SmartView.Today] == ListLook(showDone = true)) true else null }
    }
}
