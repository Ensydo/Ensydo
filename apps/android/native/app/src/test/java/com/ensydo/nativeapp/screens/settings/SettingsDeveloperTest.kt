package com.ensydo.nativeapp.screens.settings

import android.content.Context
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevStore
import com.ensydo.nativeapp.ui.DevSwitch
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.SlideTuning
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    /** The lists' side margin and the header's button shadow (nmQasenk): as they were until set, and kept when the app starts again. */
    @Test
    fun theMarginAndTheButtonShadowAreKept() {
        val margin = DevSwitches.ListMargin
        val shadow = DevSwitches.HeaderButtonShadow
        assertEquals(16, DevState().value(margin) ?: margin.usual)
        assertTrue(DevState().isOn(shadow))
        val store = DevStore { prefs }
        store.load()
        await { store.state.value != null }
        store.update { it.withValue(margin, 28).with(shadow, false) }
        await { prefs.getStringSet(DevStore.ON, null) == setOf("list-margin=28", "list-header-button-shadow=off") }
        val next = DevStore { prefs }
        next.load()
        await { next.state.value != null }
        assertEquals(28, next.state.value!!.value(margin))
        assertFalse(next.state.value!!.isOn(shadow))
    }

    // On for everyone (sN06fpU9): on where it was never touched, and where it was turned on
    // while it was off by default; off only once turned off here, and kept so.
    @Test
    fun aSwitchOnForEveryoneIsOnUntilTurnedOffHere() {
        val sync = DevSwitches.BackgroundSync
        assertTrue("never touched", DevState().isOn(sync))
        assertTrue("turned on before", DevState(on = setOf(sync.name)).isOn(sync))
        val off = DevState().with(sync, false)
        assertFalse(off.isOn(sync))
        assertTrue(off.with(sync, true).isOn(sync))
        // Stored as such, and read from the disk so (a background job's read).
        val c = ApplicationProvider.getApplicationContext<Context>()
        val dev = c.getSharedPreferences(DevStore.PREFS, Context.MODE_PRIVATE)
        dev.edit().remove(DevStore.ON).commit()
        assertTrue(offMain { DevStore.onNow(c, sync) })
        dev.edit().putStringSet(DevStore.ON, off.on).commit()
        assertFalse(offMain { DevStore.onNow(c, sync) })
        dev.edit().remove(DevStore.ON).commit()
        // Its row in Developer: on, and off with a tap.
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val state = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(state, store::update, listOf(sync)) }
            }
        }
        rule.onNodeWithTag("dev-${sync.name}").assertIsOn().performClick()
        rule.onNodeWithTag("dev-${sync.name}").assertIsOff()
        assertFalse(store.state.value!!.isOn(sync))
    }

    // The header's button shadow is on for everyone; off here stays.
    @Test
    fun aLookOnForEveryoneIsThereUntilTurnedOffHere() {
        val new = DevState()
        assertTrue(new.isOn(DevSwitches.HeaderButtonShadow))
        assertEquals(5 to 20, DevSwitches.HeaderDarkDay.usual to DevSwitches.HeaderDarkNight.usual)
        val off = new.with(DevSwitches.HeaderButtonShadow, false)
        val store = DevStore { prefs }
        store.load()
        await { store.state.value != null }
        store.update { off }
        await { prefs.getStringSet(DevStore.ON, null) == off.on }
        val next = DevStore { prefs }
        next.load()
        await { next.state.value != null }
        assertFalse("off after a restart", next.state.value!!.isOn(DevSwitches.HeaderButtonShadow))
        assertEquals("back to the usual one", DevState(), off.with(DevSwitches.HeaderButtonShadow, true))
    }

    // A phone that had one of the looks taken away (F76m0hWm): it has the one that stayed, its other settings as they were.
    @Test
    fun aLookTakenAwayIsIgnoredAndTheOthersStay() {
        val gone = setOf(
            "sheets=C", "sheets=off", "list-header=off", "list-header=D", "list-header-through=B", "list-groups=B", "group-item-light=40",
            "islands=F", "glass-islands", "glass-clear=30", "predictive-back", "predictive-back=off", "bar-trial", "bar-trial=off",
        )
        val kept = setOf("list-header-title=36", "list-header-button-shadow=off", "list-margin=24", "back-sheets=C", "bar-labels", "bar-gap=8", "jump-above-plus", "background-sync=off")
        prefs.edit().putBoolean(DevStore.SHOWN, true).putStringSet(DevStore.ON, gone + kept).commit()
        val store = DevStore { prefs }
        store.load()
        await { store.state.value != null }
        val state = store.state.value!!
        assertEquals("every switch as if the old ones had never been set", DevState(true, kept).let { d -> DevSwitches.all.map { Triple(d.isOn(it), d.pick(it), d.value(it)) } }, DevSwitches.all.map { Triple(state.isOn(it), state.pick(it), state.value(it)) })
        assertTrue(state.shown)
        assertEquals(36, state.value(DevSwitches.HeaderTitle))
        assertEquals("C", state.pick(DevSwitches.BackSheets))
        assertEquals("Signal", state.pick(DevSwitches.BackPages))
        // The page draws with them, and a change made now keeps the others.
        rule.setContent {
            val dev = store.state.collectAsState().value ?: DevState()
            EnsydoTheme { LazyColumn { developer(dev, store::update) } }
        }
        rule.onNodeWithTag("dev-bar-labels").assertIsOn()
        store.update { it.with(DevSwitches.BarLabels, false) }
        await { prefs.getStringSet(DevStore.ON, null)?.contains("bar-labels") == false }
        assertEquals(kept - "bar-labels", prefs.getStringSet(DevStore.ON, null)!! - gone)
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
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
    fun theBarsHeightIsSetByTheSliderAndGoesBack() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(DevSwitches.BarHeight, DevSwitches.BarLabels)) }
            }
        }
        rule.onNodeWithTag("dev-bar-height-value").assertTextEquals("60 dp (usual)")
        rule.onNodeWithTag("dev-bar-height-reset").assertIsNotEnabled()
        rule.onNodeWithTag("dev-bar-height").performSemanticsAction(SemanticsActions.SetProgress) { it(54.2f) }
        rule.onNodeWithTag("dev-bar-height-value").assertTextEquals("54 dp")
        rule.runOnIdle { assertEquals(DevState(on = setOf("bar-height=54")), store.state.value) }
        // The usual height is no setting of its own: it follows the bar's kind.
        rule.onNodeWithTag("dev-bar-height").performSemanticsAction(SemanticsActions.SetProgress) { it(60f) }
        rule.runOnIdle { assertEquals(DevState(), store.state.value) }
        rule.onNodeWithTag("dev-bar-height").performSemanticsAction(SemanticsActions.SetProgress) { it(80f) }
        rule.onNodeWithTag("dev-bar-height-reset").performClick()
        rule.onNodeWithTag("dev-bar-height-value").assertTextEquals("60 dp (usual)")
        rule.runOnIdle { assertEquals(DevState(), store.state.value) }
    }

    /** The gap round the active item (GaPaRNXq): right after the bar's height, and only as wide as that bar has room for. */
    @Test
    fun theGapInTheBarIsSetByTheSliderAndGoesBack() {
        val all = DevSwitches.all
        assertEquals(all.indexOf(DevSwitches.BarHeight) + 1, all.indexOf(DevSwitches.BarGap))
        val store = DevStore { prefs }
        store.update { it.with(DevSwitches.BarLabels, true) }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(DevSwitches.BarGap)) }
            }
        }
        val icons = DevSwitches.BarLabels.name
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("5 dp (usual)")
        rule.onNodeWithTag("dev-bar-gap-reset").assertIsNotEnabled()
        rule.onNodeWithTag("dev-bar-gap").performSemanticsAction(SemanticsActions.SetProgress) { it(8.2f) }
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("8 dp")
        rule.runOnIdle { assertEquals(DevState(on = setOf(icons, "bar-gap=8")), store.state.value) }
        rule.onNodeWithTag("dev-bar-gap").performSemanticsAction(SemanticsActions.SetProgress) { it(0f) }
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("0 dp")
        rule.onNodeWithTag("dev-bar-gap-reset").performClick()
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("5 dp (usual)")
        rule.runOnIdle { assertEquals(DevState(on = setOf(icons)), store.state.value) }
        // The lowest bar: a smaller usual gap, and what's set gives way to it without being forgotten.
        rule.runOnIdle { store.update { it.withValue(DevSwitches.BarHeight, 48) } }
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("3 dp (usual)")
        rule.runOnIdle { store.update { it.withValue(DevSwitches.BarGap, 16) } }
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("9 dp")
        rule.runOnIdle { store.update { it.withValue(DevSwitches.BarHeight, 84) } }
        rule.onNodeWithTag("dev-bar-gap-value").assertTextEquals("16 dp")
    }

    /** The list header's background (o3HRW6TE). */
    @Test
    fun theHeadersBackgroundIsSet() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(DevSwitches.HeaderDarkDay, DevSwitches.HeaderDarkNight, DevSwitches.HeaderTint, DevSwitches.HeaderButtonDay, DevSwitches.HeaderButtonNight, DevSwitches.HeaderTitle)) }
            }
        }
        rule.onNodeWithTag("dev-list-header-dark-light-value").assertTextEquals("5 % (usual)")
        rule.onNodeWithTag("dev-list-header-dark-dark-value").assertTextEquals("20 % (usual)")
        rule.onNodeWithTag("dev-list-header-tint-value").assertTextEquals("0 % (usual)")
        rule.onNodeWithTag("dev-list-header-tint").performSemanticsAction(SemanticsActions.SetProgress) { it(25f) }
        rule.runOnIdle { assertEquals(DevState(on = setOf("list-header-tint=25")), store.state.value) }
        rule.onNodeWithTag("dev-list-header-tint-reset").performScrollTo().performClick()
        for (theme in listOf("light", "dark")) {
            rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("dev-list-header-button-$theme"))
            rule.onNodeWithTag("dev-list-header-button-$theme-value").assertTextEquals("100 % (usual)")
        }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("dev-list-header-title"))
        rule.onNodeWithTag("dev-list-header-title-value").assertTextEquals("30 sp (usual)")
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("dev-list-header-button-dark"))
        rule.onNodeWithTag("dev-list-header-button-dark").performSemanticsAction(SemanticsActions.SetProgress) { it(0f) }
        rule.runOnIdle { assertEquals(DevState(on = setOf("list-header-button-dark=0")), store.state.value) }
    }

    /** Reset puts the looks back to the usual ones and leaves everything else (6XKp4yOX). */
    @Test
    fun resetClearsTheLooksAndNothingElse() {
        val store = DevStore { prefs }
        store.update { it.with(DevSwitches.BarLabels, true) }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update) }
            }
        }
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag("dev-looks"))
        rule.onNodeWithTag("dev-looks-reset").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("dev-islands-solid").performScrollTo().performClick()
        rule.runOnIdle { assertEquals(DevState(on = setOf(DevSwitches.BarLabels.name, "islands-solid")), store.state.value) }
        rule.onNodeWithTag("dev-looks-reset").performScrollTo().performClick()
        rule.runOnIdle { assertEquals(DevState(on = setOf(DevSwitches.BarLabels.name)), store.state.value) }
    }

    /** Dragged with a finger, the thumb keeps up though every step comes back as a new height. */
    @Test
    fun theBarsHeightFollowsAFinger() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(DevSwitches.BarHeight)) }
            }
        }
        rule.onNodeWithTag("dev-bar-height").performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(width / 20f, 0f)) }
            up()
        }
        rule.runOnIdle { assertEquals(84, store.state.value?.value(DevSwitches.BarHeight)) }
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

    /** The back gesture's styles have a group of their own, each with its sliders at what the style does (PlCJoX50). */
    @Test
    fun theBackGesturesStylesAreAGroupOfTheirOwn() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(look, DevSwitches.BackPages, DevSwitches.BackPageSide, DevSwitches.BackPageFar)) }
            }
        }
        rule.onNodeWithTag("dev-group-back-gesture").assertExists()
        // (Signal is the usual one, without sliders.)
        rule.onNodeWithTag("dev-back-pages-far").assertDoesNotExist()
        rule.onNodeWithTag("dev-back-pages-A").performClick()
        rule.onNodeWithTag("dev-back-pages-far-value").assertTextEquals("50 % (usual)")
        rule.onNodeWithTag("dev-back-pages-side-Same").performClick()
        rule.onNodeWithTag("dev-back-pages-D").performClick()
        rule.onNodeWithTag("dev-back-pages-far-value").assertTextEquals("15 % (usual)")
        rule.onNodeWithTag("dev-back-pages-side-Same").assertDoesNotExist()
    }

    /** Slide has five sliders and its starting points instead of the other styles' (q18ditIG). */
    @Test
    fun theBackGesturesSlideHasItsOwnSlidersAndStartingPoints() {
        val store = DevStore { prefs }
        rule.setContent {
            EnsydoTheme {
                val dev = store.state.collectAsState().value ?: DevState()
                LazyColumn { developer(dev, store::update, listOf(DevSwitches.BackPages, DevSwitches.BackPageFar, DevSwitches.backPagesSlide.first())) }
            }
        }
        rule.onNodeWithTag("dev-back-pages-Off").performClick()
        rule.onNodeWithTag("dev-back-pages-preset-solid-slide").assertDoesNotExist()
        rule.onNodeWithTag("dev-back-pages-Slide").performClick()
        rule.onNodeWithTag("dev-back-pages-far-value").assertDoesNotExist()
        rule.onNodeWithTag("dev-back-pages-slide-far-value").assertTextEquals("15 % (usual)")
        rule.onNodeWithTag("dev-back-pages-preset-solid-slide").performClick()
        rule.waitForIdle()
        assertEquals(listOf(100, 30, 0, 100, 0), SlideTuning.Pages.now(store.state.value!!))
        rule.onNodeWithTag("dev-back-pages-slide-far-value").assertTextEquals("100 %")
    }

    /** Signal is the usual one now (7L1Metih): what someone had picked stays, Slide with their own numbers too. */
    // @feature:views.phone-bar
    @Test
    fun whoHadPickedABackGestureKeepsIt() {
        fun read(vararg on: String): DevState {
            prefs.edit().clear().putStringSet(DevStore.ON, on.toSet()).commit()
            return again()
        }
        assertEquals("Signal", read().pick(DevSwitches.BackPages))
        assertEquals("A", read("back-pages=A", "back-pages-slide-far=30").pick(DevSwitches.BackPages))
        assertNull(read("back-pages=off", "back-pages-slide-far=30").pick(DevSwitches.BackPages))
        val slide = read("back-pages-slide-far=30")
        assertEquals("Slide", slide.pick(DevSwitches.BackPages))
        assertEquals(30, SlideTuning.Pages.now(slide).first())
        // Signal picked after that: Slide doesn't come back with the next start.
        assertEquals("Slide", again().pick(DevSwitches.BackPages))
        prefs.edit().putStringSet(DevStore.ON, slide.with(DevSwitches.BackPages, "Signal").on).commit()
        assertEquals("Signal", again().pick(DevSwitches.BackPages))
    }

    /** What the next start reads. */
    private fun again(): DevState {
        val store = DevStore { prefs }
        store.load()
        val end = System.nanoTime() + 5_000_000_000
        while (store.state.value == null && System.nanoTime() < end) Thread.sleep(5)
        return store.state.value!!
    }
}
