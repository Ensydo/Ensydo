package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.Modifier
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The Routines page's Layers sheet, from the core's sample (src/test/resources/routine-layers.json). */
class RoutineLayersTest : NotesComposeTest() {
    // @feature:habits.sidebar
    @Test
    fun readsTheCoresSwitches() {
        val m = sampleLayers
        assertEquals(listOf("kind:build", "kind:avoid"), m.kinds.map { it.key })
        assertEquals(listOf("cat:health", "cat:"), m.categories.map { it.key })
        assertEquals(listOf("mine", "area:garden", "list:home", "area:work", "list:beds"), m.lists.map { it.key })
        // An area's heading with its icon and colour; its lists say they're under it.
        val garden = m.lists[1].mark as RoutineLayerMark.Area
        assertEquals("green", garden.color)
        assertTrue(garden.glyph != null && !garden.legacy)
        assertEquals("area:work", m.lists[4].under)
        assertEquals("area:garden", m.lists[2].under)
        assertNull(m.lists[0].under)
        assertTrue(m.titled)
        assertEquals(2, m.hidden)
        assertFalse(m.kinds[1].shown)
        assertEquals(RoutineLayerMark.Kind("avoid"), m.kinds[1].mark)
        assertEquals(RoutineLayerMark.NoCategory, m.categories[1].mark)
        assertNull(m.categories[1].name)
        val home = m.lists[2]
        assertTrue(home.mark is RoutineLayerMark.List)
        assertFalse(home.shown)
        // A tap on Home shows it again in the settings record; this device's look stays.
        assertEquals(listOf("list:home"), home.toggle.show)
        assertTrue(home.toggle.writes)
        assertNull(home.toggle.kindsHidden)
        assertEquals(listOf("list:home"), home.hide.hide)
        // A kind's is this device's alone: nothing to write.
        assertFalse(m.kinds[1].toggle.writes)
        assertEquals(emptyList<String>(), m.kinds[1].toggle.kindsHidden!!.apply(listOf("avoid")))
        assertEquals(listOf("list:home"), m.showAll.show)
    }

    // @feature:habits.sidebar
    @Test
    fun theLookFollowsATapAndOnlyTheSyncedPartIsSent() {
        val look = PageLook(RoutinesView.Table, emptyList(), listOf("avoid"), false)
        val after = look.after(sampleLayers.kinds[1].toggle)
        assertEquals(emptyList<String>(), after.kindsHidden)
        assertEquals(look.solo, after.solo)
        // The key carries this device's part of the look.
        assertEquals("""{"screen":"routines","look":{"kindsHidden":["avoid"]}}""", RoutinesViewModel.key(look))
        assertEquals("""{"screen":"routines","look":{"view":"year","solo":["mine"],"todayOnly":true}}""", RoutinesViewModel.key(PageLook(RoutinesView.Year, listOf("mine"), emptyList(), true)))
    }

    // @feature:habits.sidebar
    @Test
    fun aTapSwitchesARowAndAHoldOffersShowOnlyThis() {
        val acts = mutableListOf<LayerAct>()
        val today = mutableListOf<Boolean>()
        // Scrolled as the sheet does: the foot is below a phone's height.
        rule.setContent { EnsydoTheme { Column(Modifier.verticalScroll(rememberScrollState())) { RoutineLayers(sampleLayers, { acts += it }, { today += it }) } } }
        val home = sampleLayers.lists.first { it.key == "list:home" }
        rule.onNodeWithTag("routine-layer-list:home").assertExists()
        rule.onNodeWithText("Home").performClick()
        assertEquals(home.toggle, acts.last())
        rule.onNodeWithText("Home").performTouchInput { longClick() }
        rule.onNodeWithTag("routine-layer-only").performClick()
        assertEquals(home.only, acts.last())
        rule.onNodeWithTag("routine-layers-today-switch").performClick()
        assertEquals(listOf(true), today)
        rule.onNodeWithTag("routine-layers-show-all").performScrollTo().performClick()
        assertEquals(sampleLayers.showAll, acts.last())
        rule.onNodeWithTag("routine-layers-hide-all").performScrollTo().performClick()
        assertEquals(sampleLayers.hideAll, acts.last())
    }

    // @feature:habits.sidebar
    @Test
    fun anAreaHeadingFoldsItsListsAway() {
        var folded by mutableStateOf(emptySet<String>())
        rule.setContent { EnsydoTheme { RoutineLayers(sampleLayers, {}, {}, folded = folded, onFold = { k -> folded = if (k in folded) folded - k else folded + k }) } }
        rule.onNodeWithTag("routine-layer-list:beds").assertExists()
        rule.onNode(hasTestTag("routine-layer-fold") and hasAnyAncestor(hasTestTag("routine-layer-area:work"))).performClick()
        assertEquals(setOf("area:work"), folded)
        rule.onNodeWithTag("routine-layer-list:beds").assertDoesNotExist()
        // The other area's lists stay; the heading opens them again.
        rule.onNodeWithTag("routine-layer-list:home").assertExists()
        rule.onNode(hasTestTag("routine-layer-fold") and hasAnyAncestor(hasTestTag("routine-layer-area:work"))).performClick()
        rule.onNodeWithTag("routine-layer-list:beds").assertExists()
    }
}

/** The page's view model over a core that never answers a tap: its taps all land on the one model. */
@RunWith(RobolectricTestRunner::class)
class RoutineLayersTapsTest {
    /**
     * The core as far as the sheet goes: the sample's rows, shown and soloed as the key's look
     * and the synced rows say, with a new model at each write.
     */
    private class Core : ScreenSource {
        val sent = mutableListOf<JSONObject>()
        private val sample = RoutineLayersTest::class.java.getResource("/routine-layers.json")!!.readText()
        private val hidden = JSONObject(sample).let { l -> listOf("categories", "lists").flatMap { g -> l.getJSONArray(g).let { a -> List(a.length()) { a.getJSONObject(it) } } } }
            .filter { !it.getBoolean("shown") }.map { it.getString("key") }.toMutableSet()
        private val watchers = mutableListOf<() -> Unit>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            synchronized(watchers) { watchers += onChange }
            onChange()
            return AutoCloseable { synchronized(watchers) { watchers -= onChange } }
        }

        private fun JSONArray?.strings() = if (this == null) emptyList() else List(length()) { getString(it) }

        override fun read(key: String): String {
            val look = JSONObject(key).optJSONObject("look")
            val solo = look?.optJSONArray("solo").strings()
            val kindsHidden = look?.optJSONArray("kindsHidden").strings()
            val layers = JSONObject(sample)
            for (g in listOf("kinds", "categories", "lists")) {
                val rows = layers.getJSONArray(g)
                for (i in 0 until rows.length()) {
                    val r = rows.getJSONObject(i)
                    val k = r.getString("key")
                    val shown = if (g == "kinds") k.removePrefix("kind:") !in kindsHidden else synchronized(hidden) { k !in hidden }
                    r.put("shown", shown).put("soloed", k in solo)
                }
            }
            return JSONObject().put("screen", "routines").put("groups", JSONArray()).put("layers", layers).toString()
        }

        override fun send(event: () -> JSONObject) {
            val e = event()
            synchronized(sent) { sent += e }
            e.optJSONObject("changes")?.let { c ->
                synchronized(hidden) {
                    hidden += c.getJSONArray("hide").strings()
                    hidden -= c.getJSONArray("show").strings().toSet()
                }
            }
            synchronized(watchers) { watchers.toList() }.forEach { it() }
        }

        fun changes() = synchronized(sent) { sent.mapNotNull { it.optJSONObject("changes") } }
    }

    private fun <T> waitFor(what: () -> T?): T = runBlocking {
        withTimeoutOrNull(5_000) {
            var v = what()
            while (v == null) {
                delay(10)
                v = what()
            }
            v
        } ?: throw AssertionError("timed out: look ${vm?.look?.value}, rows ${vm?.layers?.value?.let { l -> (l.kinds + l.categories + l.lists).map { "${it.key}=${it.shown}/${it.soloed}" } }}, sent ${core?.sent}")
    }

    private var vm: RoutinesViewModel? = null
    private var core: Core? = null

    private fun RoutinesViewModel.row(key: String, shown: Boolean? = null): RoutineLayerRow =
        waitFor { layers.value?.row(key)?.takeIf { shown == null || it.shown == shown } }

    private fun RoutineLayersModel.row(key: String) = (kinds + categories + lists).firstOrNull { it.key == key }

    private fun JSONArray.strings() = List(length()) { getString(it) }

    // @feature:habits.sidebar
    @Test
    fun quickTapsBeforeTheModelComesAddUp() {
        val core = Core().also { this.core = it }
        val vm = RoutinesViewModel(core).also { this.vm = it }
        // Solo Only me, then Home at once: both soloed.
        val mine = vm.row("mine")
        val home = vm.row("list:home")
        vm.solo(mine)
        vm.solo(home)
        waitFor { vm.look.value?.solo?.takeIf { it == listOf("mine", "list:home") } }
        // Avoid off, Build off, Avoid on again, each tap on the row as first drawn: as tapped.
        val avoid = vm.row("kind:avoid")
        assertTrue(avoid.shown)
        vm.toggle(avoid)
        vm.toggle(vm.row("kind:build"))
        vm.toggle(avoid)
        waitFor { vm.look.value?.kindsHidden?.takeIf { it == listOf("build") } }
        // The sheet draws the last taps, then the models.
        assertTrue(vm.row("kind:avoid", shown = true).shown)
        assertFalse(vm.row("kind:build", shown = false).shown)
        // Home (hidden) shown, then hidden again from the same drawn row: the second tap isn't lost.
        val list = vm.row("list:home")
        assertFalse(list.shown)
        vm.toggle(list)
        vm.toggle(list)
        val changes = waitFor { core.changes().takeIf { it.size == 2 } }
        assertEquals(listOf("list:home"), changes[0].getJSONArray("show").strings())
        assertEquals(listOf("list:home"), changes[1].getJSONArray("hide").strings())
        assertFalse(vm.row("list:home", shown = false).shown)
    }

    // @feature:habits.sidebar
    @Test
    fun tapsWhileWaitingTapsRunStayInOrder() {
        val core = Core().also { this.core = it }
        val vm = RoutinesViewModel(core).also { this.vm = it }
        val mine = vm.row("mine")
        // Solo and unsolo Only me in quick turns, while the models of the last taps come on the
        // core's side: a tap that comes as a waiting one is sent mustn't overtake it. An odd
        // number of taps: soloed at the end.
        repeat(41) {
            vm.solo(mine)
            if (it % 3 == 0) Thread.sleep(1)
        }
        waitFor { vm.look.value?.solo?.takeIf { it == listOf("mine") } }
        Thread.sleep(200)
        assertEquals(listOf("mine"), vm.look.value?.solo)
        assertTrue(vm.row("mine").soloed)
    }

    // @feature:habits.page
    @Test
    fun allRoutinesShowsARoutinesRowsThatAreOff() {
        val core = Core()
        val vm = RoutinesViewModel(core)
        assertFalse(vm.row("list:home").shown)
        assertTrue(vm.row("kind:build").shown)
        // Its place (off) and its kind (on): only the place is shown again.
        vm.showRows(listOf("list:home", "kind:build"))
        assertTrue(vm.row("list:home", shown = true).shown)
        val changes = core.changes()
        assertEquals(1, changes.size)
        assertEquals(listOf("list:home"), changes[0].getJSONArray("show").strings())
    }
}

/** The core's Layers sheet from src/test/resources/routine-layers.json. */
internal val sampleLayers: RoutineLayersModel by lazy {
    RoutineLayersModel.parse(JSONObject(RoutineLayersTest::class.java.getResource("/routine-layers.json")!!.readText()))
}
