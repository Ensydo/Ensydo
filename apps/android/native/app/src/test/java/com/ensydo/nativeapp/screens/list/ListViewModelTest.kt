package com.ensydo.nativeapp.screens.list

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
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
    private open class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()
        val sent = CopyOnWriteArrayList<JSONObject>()
        val closed = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable { closed.add(key) }
        }

        override fun read(key: String): String? {
            val showDone = JSONObject(key).optJSONObject("look")?.optBoolean("showDone") == true
            return """{"screen":"list","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc","doneMode":"${if (showDone) "inline" else "off"}",""" +
                """"groupings":[],"sortings":[]},"sections":[],"rows":[],"groups":[],"done":[],"doneSubtasks":0,"parts":[]}"""
        }

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private class Mem(var look: ListLook = ListLook(), var foldedKeys: Set<String> = emptySet(), var defaults: ViewConfig? = null) : ListStore {
        override fun look(listId: String) = look
        override fun saveLook(listId: String, look: ListLook) { this.look = look }
        override fun defaultView() = defaults
        override val defaultViews = kotlinx.coroutines.flow.MutableSharedFlow<ViewConfig>(replay = 1)
        override fun saveDefaultView(view: ViewConfig) { defaults = view; defaultViews.tryEmit(view) }
        override fun folded() = foldedKeys
        override fun saveFolded(keys: Set<String>) { foldedKeys = keys }
        var defaultWidth: Int? = null
        override fun defaultColumnWidth() = defaultWidth
        override val defaultColumnWidths = kotlinx.coroutines.flow.MutableSharedFlow<Int>(replay = 1)
        override fun saveDefaultColumnWidth(width: Int) { defaultWidth = width; defaultColumnWidths.tryEmit(width) }
    }

    private fun <T> wait(check: () -> T?): T = runBlocking {
        withTimeout(5_000) {
            var v = check()
            while (v == null) { kotlinx.coroutines.delay(10); v = check() }
            v
        }
    }

    /** A list that says it's a board when its look picks Board, and that board's screen. */
    private class Boards : Fake() {
        override fun read(key: String): String? {
            val o = JSONObject(key)
            val board = o.optJSONObject("look")?.optString("layout") == "board"
            if (o.getString("screen") == "board") {
                return """{"screen":"board","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc"},"sections":[],""" +
                    """"columns":[{"key":{"kind":"noSection"},"rows":[],"count":0}],"done":[],"doneColumn":true}"""
            }
            return super.read(key)!!.replace("\"parts\":[]", "\"parts\":[],\"layout\":\"${if (board) "board" else "list"}\"")
        }
    }

    /** A list that is a shopping list while [on], grouped as its look says. */
    private class Shop : Fake() {
        @Volatile var on = false
        val changes = CopyOnWriteArrayList<() -> Unit>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            changes.add(onChange)
            return super.watch(key, onChange)
        }

        override fun read(key: String): String? {
            val group = JSONObject(key).optJSONObject("look")?.optJSONObject("view")?.optString("group").orEmpty().ifEmpty { "section" }
            return super.read(key)!!.replace("\"group\":\"section\"", "\"group\":\"$group\"").replace("\"parts\":[]", "\"parts\":[],\"shopping\":$on")
        }

        fun turn(to: Boolean) {
            on = to
            changes.forEach { it() }
        }
    }

    // Its groups are sections: a list grouped by date shows them, and by date again after the Undo.
    // @feature:lists.shopping
    @Test
    fun aShoppingListShowsItsSectionsUntilItIsUndone() {
        val screens = Shop()
        val vm = ListViewModel(screens, "l", Mem(ListLook(view = ViewConfig("due", "manual", "asc"))), Dispatchers.Default)
        fun model() = (vm.state.value as? ScreenState.Ready)?.model
        wait { model()?.takeIf { it.options.group == "due" } }

        vm.setShopping(true)
        val sent = screens.sent.last { it.optString("event") == "setShopping" }
        assertEquals("lists", sent.getString("feature"))
        assertEquals("l", sent.getString("id"))
        assertTrue(sent.getBoolean("on"))
        // Still grouped by section while the core hasn't answered.
        wait { model()?.takeIf { it.options.group == "section" && !it.shopping } }
        screens.turn(true)
        wait { model()?.takeIf { it.shopping } }
        screens.turn(false)
        wait { model()?.takeIf { !it.shopping && it.options.group == "due" } }
    }

    // @feature:lists.shopping
    @Test
    fun whatsOftenBoughtIsPutOnTheListAgain() {
        val screens = Fake()
        ListViewModel(screens, "l", Mem(), Dispatchers.Default).buyAgain("Butter")
        val sent = screens.sent.last { it.optString("event") == "buyAgain" }
        assertEquals("l", sent.getString("list"))
        assertEquals("Butter", sent.getString("title"))
    }

    // @feature:board.columns
    @Test
    fun aBoardsScreenIsShownOnlyWhileTheListIsABoard() {
        val screens = Boards()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        assertTrue(screens.watched.none { JSONObject(it).getString("screen") == "board" })

        vm.setLayout("board")
        val board = ListLook(layout = "board")
        val ready = runBlocking { withTimeout(5_000) { vm.board.first { it is ScreenState.Ready } } }
        assertEquals(listOf("none"), (ready as ScreenState.Ready).model.columns.map { it.key })
        assertTrue(screens.watched.contains(boardKey("l", board)))

        // Back to a list: the board's screen is hidden, and no other look's board is shown for it.
        vm.setLayout("list")
        wait { if (screens.closed.contains(boardKey("l", board))) true else null }
        wait { if (vm.board.value == ScreenState.Loading) true else null }
        assertTrue(screens.watched.none { it == boardKey("l", ListLook(layout = "list")) })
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

    // @feature:views.page-filter
    @Test
    fun whatsTypedRidesInTheListsKeyAndIsNeverKept() {
        val screens = Fake()
        val store = Mem(ListLook(showDone = true))
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }

        vm.setQuery("rpt")
        val typed = ListLook(showDone = true, filter = ListFilter(query = "rpt"))
        wait { if (screens.watched.contains(listKey("l", typed))) true else null }
        assertEquals("rpt", JSONObject(listKey("l", typed)).getJSONObject("look").getJSONObject("filter").getString("query"))
        assertEquals(ListLook(showDone = true), store.look)

        // Reset (the chips) keeps it; emptied, it's out of the key.
        vm.setFilter { it.withTag("work", FilterPick.In) }
        vm.reset()
        assertEquals(ListFilter(query = "rpt"), vm.look.value?.filter)
        vm.setQuery("")
        wait { if (screens.watched.contains(listKey("l", ListLook(showDone = false)))) true else null }
    }

    // @feature:views.page-filter
    // A filter field brought back after the process died types before the look is read: that
    // text still filters, and a query of only spaces filters nothing (as the core reads it).
    @Test
    fun whatsTypedBeforeTheLookIsReadStillFilters() {
        val gate = java.util.concurrent.CountDownLatch(1)
        val pool = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            pool.execute { gate.await() }
            val screens = Fake()
            val vm = ListViewModel(screens, "l", Mem(ListLook(showDone = true)), pool.asCoroutineDispatcher())
            vm.setQuery("rpt")
            gate.countDown()
            wait { if (screens.watched.contains(listKey("l", ListLook(showDone = true, filter = ListFilter(query = "rpt"))))) true else null }
            assertTrue(ListFilter(query = "  ").isEmpty)
        } finally {
            pool.shutdownNow()
        }
    }

    // @feature:views.page-filter
    // A task added while filtering stays shown (the web's `TaskFilter.added`, OLyuWU5R): its id
    // rides in the filter until the filter changes; with no filter, an add changes nothing.
    @Test
    fun aTaskAddedWhileFilteringRidesInTheKeyUntilTheFilterChanges() {
        val screens = Fake()
        val store = Mem()
        val adds = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 4)
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default, tasksAdded = adds)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        wait { if (adds.subscriptionCount.value > 0) true else null }

        adds.tryEmit("a")
        Thread.sleep(50)
        assertEquals(null, vm.look.value?.filter)

        vm.setQuery("rpt")
        adds.tryEmit("b")
        val kept = ListLook(filter = ListFilter(query = "rpt", added = setOf("b")))
        wait { if (screens.watched.contains(listKey("l", kept))) true else null }
        assertEquals(listOf("b"), (0 until 1).map { JSONObject(listKey("l", kept)).getJSONObject("look").getJSONObject("filter").getJSONArray("added").getString(it) })
        assertEquals(ListLook(), store.look)

        // A new query, or a chip, starts over.
        vm.setQuery("rp")
        assertEquals(ListFilter(query = "rp"), vm.look.value?.filter)
        adds.tryEmit("c")
        wait { if (vm.look.value?.filter?.added == setOf("c")) true else null }
        vm.setFilter { it.withTag("work", FilterPick.In) }
        assertEquals(emptySet<String>(), vm.look.value?.filter?.added)
    }

    // @feature:sections.manage
    // A column's Add section left goes to the core's lists feature with the list, the section
    // beside and the default name (ZqLVYZTM).
    @Test
    fun addSectionSendsTheListTheSectionBesideAndTheName() {
        val screens = Fake()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        vm.addSection("s1", before = true, name = "Add section")
        val e = wait { screens.sent.firstOrNull { it.optString("event") == "addSection" } }
        assertEquals("lists", e.getString("feature"))
        assertEquals(listOf("l", "s1", "Add section"), listOf(e.getString("list"), e.getString("beside"), e.getString("name")))
        assertTrue(e.getBoolean("before"))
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

    // The slider's drag only moves the columns (no new key, nothing kept); its end puts the width,
    // within the web's 200–640, in the list's look, which the core applies.
    // @feature:board.column-width
    @Test
    fun aBoardsColumnWidthIsKeptInTheLookOnceTheDragEnds() {
        val store = Mem(ListLook(columnWidth = 400))
        val f = Fake()
        val vm = ListViewModel(f, "l", store, Dispatchers.Default)
        wait { if (f.watched.contains(listKey("l", ListLook(columnWidth = 400)))) true else null }
        val watched = f.watched.toList()
        vm.dragColumnWidth(900)
        assertEquals(640, vm.columnWidth.value)
        vm.dragColumnWidth(120)
        assertEquals(200, vm.columnWidth.value)
        Thread.sleep(50)
        assertEquals(watched, f.watched.toList())
        assertEquals(400, store.look.columnWidth)
        vm.setColumnWidth(120)
        wait { if (store.look.columnWidth == 200) true else null }
        wait { if (f.watched.contains(listKey("l", ListLook(columnWidth = 200)))) true else null }
    }

    // Reset clears a board's own width with its view; Use for new lists makes it the device's, which every open list's key carries.
    // @feature:board.column-width
    @Test
    fun resetClearsAColumnWidthAndUseForNewListsMakesItTheDevices() {
        val store = Mem(ListLook(layout = "board", columnWidth = 280))
        val f = Boards()
        val other = ListViewModel(f, "o", store, Dispatchers.Default)
        wait { other.look.value }
        val vm = ListViewModel(f, "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready && it.model.board } } }
        val applied = ViewConfig("section", "manual", "asc")
        vm.useForNewLists(applied)
        wait { if (store.defaultWidth == 280) true else null }
        wait { if (other.look.value?.defaultColumnWidth == 280) true else null }
        // Kept once for the device, not with each list's look.
        assertEquals(null, store.look.defaultColumnWidth)
        vm.resetView(null)
        wait { if (store.look == ListLook(layout = "board")) true else null }
        assertEquals(null, vm.columnWidth.value)
        assertEquals(280, vm.look.value?.defaultColumnWidth)
    }

    // On a list laid out as rows, Use for new lists leaves the device's column width alone (the web's).
    // @feature:board.column-width
    @Test
    fun useForNewListsOnAListLeavesTheColumnWidth() {
        val store = Mem(ListLook(columnWidth = 280))
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        vm.useForNewLists(ViewConfig("section", "manual", "asc"))
        wait { store.defaults }
        Thread.sleep(50)
        assertEquals(null, store.defaultWidth)
    }

    // @feature:views.options @feature:views.sort-group
    @Test
    fun theViewOptionsWriteTheFullConfig() {
        val store = Mem()
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        wait { vm.look.value }
        vm.setView(ViewConfig("due", "due", "desc"))
        wait { if (store.look.view == ViewConfig("due", "due", "desc")) true else null }
    }

    // @feature:views.options
    @Test
    fun theDevicesDefaultsGoInTheKeyButNotInTheListsStoredLook() {
        val defaults = ViewConfig("due", "due", "asc")
        val screens = Fake()
        val store = Mem(defaults = defaults)
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        wait { if (screens.watched.contains(listKey("l", ListLook(defaultView = defaults)))) true else null }
        vm.setView(ViewConfig("none", "title", "asc", lines = 1))
        wait { if (store.look.view == ViewConfig("none", "title", "asc", lines = 1)) true else null }
        assertEquals(null, store.look.defaultView)
        assertEquals(defaults, vm.look.value?.defaultView)
    }

    // @feature:views.options
    @Test
    fun useForNewListsKeepsTheAppliedViewAsTheDefaultsAndReKeys() {
        val screens = Fake()
        val store = Mem()
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        wait { vm.look.value }
        val applied = ViewConfig("priority", "priority", "asc", lines = 0, notes = true)
        vm.useForNewLists(applied)
        wait { if (store.defaults == applied) true else null }
        wait { if (screens.watched.contains(listKey("l", ListLook(defaultView = applied)))) true else null }
        // The list's own look is left as it was.
        assertEquals(null, vm.look.value?.view)
    }

    // @feature:views.options
    @Test
    fun useForNewListsOnAnotherListReKeysAListStillOpen() {
        val screens = Fake()
        val store = Mem()
        val behind = ListViewModel(screens, "a", store, Dispatchers.Default)
        wait { behind.look.value }
        val front = ListViewModel(screens, "b", store, Dispatchers.Default)
        wait { front.look.value }
        val applied = ViewConfig("due", "due", "asc", lines = 1)
        front.useForNewLists(applied)
        wait { if (screens.watched.contains(listKey("a", ListLook(defaultView = applied)))) true else null }
        assertEquals(applied, behind.look.value?.defaultView)
    }

    // @feature:views.options
    @Test
    fun resetSetsTheViewTheCoreSaidOrClearsIt() {
        val store = Mem(ListLook(ViewConfig("none", "title", "desc", notes = true), showDone = true))
        val vm = ListViewModel(Fake(), "l", store, Dispatchers.Default)
        wait { vm.look.value }
        vm.resetView(ViewConfig("section", "manual", "asc"))
        wait { if (store.look.view == ViewConfig("section", "manual", "asc")) true else null }
        vm.resetView(null)
        wait { if (store.look == ListLook(showDone = true)) true else null }
    }

    // @feature:views.completed-toggle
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

    /** A board shows its done tasks or not, tap by tap, and keeps the list layout's Completed section (eTJgNVCf). */
    // @feature:views.completed-toggle
    @Test
    fun aBoardsCompletedChipOnlyShowsAndHides() {
        val section = ListLook(showDone = true, doneSection = true, layout = "board")
        val store = Mem(section)
        val vm = ListViewModel(Boards(), "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        vm.cycleDone()
        assertEquals(section.copy(showDone = false), vm.look.value)
        vm.cycleDone()
        vm.cycleDone()
        vm.cycleDone()
        assertEquals(section, vm.look.value)
        wait { if (store.look == section) true else null }
    }

    /** A list of 300 rows without sections, read by windows. */
    private class Long : Fake() {
        override fun read(key: String): String = """{"screen":"list","id":"l","name":"Work","options":{"group":"section","sort":"manual","dir":"asc",""" +
            """"doneMode":"off","groupings":[],"sortings":[]},"sections":[],"doneSubtasks":0,"count":300,"doneCount":0,"from":0,""" +
            """"parts":[{"key":"none","head":null,"at":0,"rows":300,"open":300}],"items":[]}"""
    }

    private fun windows(f: Fake) = f.sent.filter { it.getString("event") == "window" }.map { it.getInt("from") to it.getInt("to") }

    @Test
    fun aListAsksForAWindowBeforeItsShownAndMovesItAsThePageScrolls() {
        val screens = Long()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        assertEquals(listOf(0 to 60), windows(screens))
        assertEquals(JSONObject(listKey("l", ListLook())).toString(), screens.sent.first().getJSONObject("key").toString())
        // Rows within the window, with room to spare: nothing to ask.
        vm.window(10, 25)
        assertEquals(1, windows(screens).size)
        vm.window(100, 115)
        assertEquals(listOf(0 to 60, 60 to 155), windows(screens))
        vm.window(101, 116)
        assertEquals(2, windows(screens).size)
        // The end: the window may stop at the count.
        vm.window(285, 300)
        vm.window(286, 300)
        assertEquals(listOf(245 to 340), windows(screens).drop(2))
        // Read whole (to find a task in), then by a window again as soon as the page says what it shows.
        vm.window(0, 300)
        assertEquals(0 to 340, windows(screens).last())
        vm.window(285, 300)
        assertEquals(245 to 340, windows(screens).last())
        // A new look: its key is asked for the rows where the page is, not from the top.
        vm.cycleDone()
        val inline = JSONObject(listKey("l", ListLook(showDone = true, doneSection = false))).toString()
        val asked = wait { screens.sent.lastOrNull { it.getString("event") == "window" && it.getJSONObject("key").toString() == inline } }
        assertEquals(245 to 340, asked.getInt("from") to asked.getInt("to"))
    }

    /** The Tags sheet open: every tag is asked for, also of the next key (a tag tapped), until it closes. */
    // @feature:tags.filter
    @Test
    fun theOpenTagsSheetAsksForEveryTagAcrossLooks() {
        val screens = Long()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        fun all() = screens.sent.filter { it.getString("event") == "window" }.map { it.getBoolean("allTags") }
        vm.allTags(true)
        vm.allTags(true)
        assertEquals(listOf(false, true), all())
        vm.setFilter { it.withTag("work", FilterPick.In) }
        wait { if (all().size == 3) true else null }
        vm.window(100, 115)
        vm.allTags(false)
        assertEquals(listOf(false, true, true, true, false), all())
        assertEquals(windows(screens)[3], windows(screens)[4])
    }

    /** A chip under Completed asks for that kind; the next look and window keep it. */
    // @feature:tasks.wont-do
    @Test
    fun thePickedKindOfCompletedStaysAcrossLooksAndWindows() {
        val screens = Long()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        fun kinds() = screens.sent.filter { it.getString("event") == "window" }.map { it.getString("done") }
        vm.doneKind(DoneKind.WontDo)
        vm.doneKind(DoneKind.WontDo)
        assertEquals(listOf("all", "wontdo"), kinds())
        assertEquals(windows(screens)[0], windows(screens)[1])
        vm.setFilter { it.withTag("work", FilterPick.In) }
        wait { if (kinds().size == 3) true else null }
        vm.window(100, 115)
        vm.doneKind(DoneKind.All)
        assertEquals(listOf("all", "wontdo", "wontdo", "wontdo", "all"), kinds())
    }

    @Test
    fun aWholeModelAsksForTheWindowAgain() {
        val screens = Fake()
        val vm = ListViewModel(screens, "l", Mem(), Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        // The fake's core had no window: asked again.
        wait { if (windows(screens).size >= 2) true else null }
        assertEquals(0 to 60, windows(screens).last())
    }

    // @feature:views.layout-sync
    @Test
    fun aPickedViewTypeGoesToTheCoreForTheUsersOtherDevices() {
        val screens = Fake()
        val store = Mem()
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready } } }
        vm.setLayout("notebook")
        val sent = wait { screens.sent.firstOrNull { it.optString("event") == "setListLayout" } }
        assertEquals("lists", sent.getString("feature"))
        assertEquals("l", sent.getString("id"))
        assertEquals("notebook", sent.getString("layout"))
        // And this device's look, as before.
        wait { if (store.look.notebook == true) true else null }
        // View options' other choices stay this device's: nothing more for the core.
        vm.setView(ViewConfig("due", "due", "asc"))
        wait { if (store.look.view == ViewConfig("due", "due", "asc")) true else null }
        assertEquals(1, screens.sent.count { it.optString("event") == "setListLayout" })
    }

    /** The core shows the list as a notebook: the view type picked on another device. */
    private class SyncedNotebook : Fake() {
        override fun read(key: String): String? = super.read(key)!!.replace("\"parts\":[]", "\"parts\":[],\"notebook\":true")
    }

    // @feature:views.layout-sync
    @Test
    fun aViewChangeGoesOnTopOfTheViewTypeTheListShowsWith() {
        val screens = SyncedNotebook()
        val store = Mem(ListLook(layout = "list"))
        val vm = ListViewModel(screens, "l", store, Dispatchers.Default)
        runBlocking { withTimeout(5_000) { vm.state.first { it is ScreenState.Ready && it.model.notebook } } }
        val newest = ViewConfig("none", "created", "asc")
        vm.setView(newest)
        // Kept as a notebook sorted so, so the core's notebook doesn't hide the change.
        val look = wait { store.look.takeIf { it.view == newest } }
        assertEquals(true, look.notebook)
        assertEquals("list", look.layout)
    }
}
