package com.ensydo.nativeapp.screens.settings

import android.content.Context
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitch
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings › Developer: this device's switches, and how it's found (five taps on the version). */
class SettingsDeveloperTest : NotesComposeTest() {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("dev-test", Context.MODE_PRIVATE)
    private val look = DevSwitch("look", "A look", "What it does.", "XKgLxCEo")
    private val looks = DevSwitch("looks", "Looks", "A: one. B: two.", "XKgLxCEo", options = listOf("A", "B"))
    private val other = DevSwitch("other", "Another", "What it does.", "XKgLxCEo")

    @Test
    fun aSwitchIsKeptOnTheDevice() {
        val store = DevStore { prefs }
        assertNull("not read yet", store.state.value)
        store.load()
        await { store.state.value != null }
        assertEquals(DevState(), store.state.value)
        store.toggleShown()
        store.update { it.with(look, true) }
        store.update { it.with(other, true) }
        store.update { it.with(other, false) }
        assertEquals("at once", DevState(shown = true, on = setOf("look")), store.state.value)
        await { prefs.getStringSet(DevStore.ON, null) == setOf("look") }
        val next = DevStore { prefs }
        next.load()
        await { next.state.value != null }
        assertEquals(DevState(shown = true, on = setOf("look")), next.state.value)
    }

    @Test
    fun aRowFlipsItsSwitch() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(look, other, looks)) }
            }
        }
        rule.onNodeWithTag("dev-look").assertIsOff().performClick()
        rule.onNodeWithTag("dev-look").assertIsOn()
        rule.onNodeWithTag("dev-other").assertIsOff()
    }

    @Test
    fun aSwitchBetweenLooksPicksOneAndGoesOff() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(looks)) }
            }
        }
        rule.onNodeWithTag("dev-looks-B").performClick()
        rule.runOnIdle { assertEquals(DevState(on = setOf("looks=B")), store.state.value) }
        rule.onNodeWithTag("dev-looks-A").performClick()
        rule.runOnIdle { assertEquals("A", store.state.value?.pick(looks)) }
        rule.onNodeWithTag("dev-looks-Off").performClick()
        rule.runOnIdle { assertEquals(DevState(), store.state.value) }
    }

    @Test
    fun anOptionThatIsGoneIsOff() {
        assertNull(DevState(on = setOf("looks=Z")).pick(looks))
        assertFalse(DevState(on = setOf("looks=Z")).isOn(looks))
    }

    @Test
    fun fiveTapsOnTheVersionShowDeveloper() {
        var shown = 0
        rule.setContent {
            EnsydoTheme {
                SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, {}, page = "about", version = "1.42.0", onDeveloper = { shown++ })
            }
        }
        repeat(4) { rule.onNodeWithTag("about-version").performClick() }
        assertEquals(0, shown)
        rule.onNodeWithTag("about-version").performClick()
        assertEquals(1, shown)
    }

    @Test
    fun slowTapsDoNot() {
        var shown = 0
        val taps = VersionTaps { shown++ }
        for (i in 0L..9L) taps.tap(i * 600)
        assertEquals(0, shown)
    }

    @Test
    fun settingsListsDeveloperOnlyWhileItIsShown() {
        val opened = mutableListOf<String>()
        var shown by mutableStateOf(false)
        rule.setContent {
            EnsydoTheme { SettingsHome(SearchCore(), sectionsSample(), remember { Chrome() }, developer = shown) { id, _ -> opened += id } }
        }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("settings-section-about"))
        rule.onAllNodes(hasTestTag("settings-section-developer")).assertCountEquals(0)
        rule.runOnIdle { shown = true }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("settings-section-developer"))
        rule.onNodeWithTag("settings-section-developer").performClick()
        assertEquals(listOf("developer"), opened)
    }

    @Test
    fun everySwitchHasItsOwnName() {
        assertEquals(DevSwitches.all.size, DevSwitches.all.map { it.name }.toSet().size)
    }
}
