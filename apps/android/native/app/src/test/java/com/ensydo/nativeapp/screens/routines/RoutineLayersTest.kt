package com.ensydo.nativeapp.screens.routines

import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Routines page's Layers sheet, from the core's sample (src/test/resources/routine-layers.json). */
class RoutineLayersTest : NotesComposeTest() {
    // @feature:habits.sidebar
    @Test
    fun readsTheCoresSwitches() {
        val m = sampleLayers
        assertEquals(listOf("kind:build", "kind:avoid"), m.kinds.map { it.key })
        assertEquals(listOf("cat:health", "cat:"), m.categories.map { it.key })
        assertEquals(listOf("mine", "list:home"), m.lists.map { it.key })
        assertTrue(m.titled)
        assertEquals(2, m.hidden)
        assertFalse(m.kinds[1].shown)
        assertEquals(RoutineLayerMark.Kind("avoid"), m.kinds[1].mark)
        assertEquals(RoutineLayerMark.NoCategory, m.categories[1].mark)
        assertNull(m.categories[1].name)
        val home = m.lists[1]
        assertTrue(home.mark is RoutineLayerMark.List)
        assertFalse(home.shown)
        // A tap on Home shows it again in the settings record; this device's look stays.
        assertEquals(listOf("list:home"), home.toggle.show)
        assertTrue(home.toggle.writes)
        assertNull(home.toggle.kindsHidden)
        // A kind's is this device's alone: nothing to write.
        assertFalse(m.kinds[1].toggle.writes)
        assertEquals(emptyList<String>(), m.kinds[1].toggle.kindsHidden)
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
        rule.setContent { EnsydoTheme { RoutineLayers(sampleLayers, { acts += it }, { today += it }) } }
        val home = sampleLayers.lists[1]
        rule.onNodeWithTag("routine-layer-list:home").assertExists()
        rule.onNodeWithText("Home").performClick()
        assertEquals(home.toggle, acts.last())
        rule.onNodeWithText("Home").performTouchInput { longClick() }
        rule.onNodeWithTag("routine-layer-only").performClick()
        assertEquals(home.only, acts.last())
        rule.onNodeWithTag("routine-layers-today-switch").performClick()
        assertEquals(listOf(true), today)
        rule.onNodeWithTag("routine-layers-show-all").performClick()
        assertEquals(sampleLayers.showAll, acts.last())
        rule.onNodeWithTag("routine-layers-hide-all").performClick()
        assertEquals(sampleLayers.hideAll, acts.last())
    }
}

/** The core's Layers sheet from src/test/resources/routine-layers.json. */
internal val sampleLayers: RoutineLayersModel by lazy {
    RoutineLayersModel.parse(JSONObject(RoutineLayersTest::class.java.getResource("/routine-layers.json")!!.readText()))
}
