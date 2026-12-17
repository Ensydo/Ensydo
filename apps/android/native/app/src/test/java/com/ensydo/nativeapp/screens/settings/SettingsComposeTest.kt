package com.ensydo.nativeapp.screens.settings

import android.content.Context
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.AnimationsChoice
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DensityChoice
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LocalRowDensity
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.tokens.RowDensity
import com.ensydo.nativeapp.ui.tokens.TextScale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.robolectric.annotation.Config

/** Settings › Appearance: a choice goes into the device's store and the theme applies it at once. */
class SettingsComposeTest : NotesComposeTest() {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("appearance-test", Context.MODE_PRIVATE)
    private val store = AppearanceStore { prefs }

    /** What the theme gave the content, read as it composes. */
    private var dark = false
    private var fontScale = 0f
    private var baseFontScale = 0f
    private var rows = DensityChoice.Normal
    private var reduced = false

    @Before
    fun clear() {
        prefs.edit().clear().commit()
    }

    private fun show() {
        rule.setContent {
            baseFontScale = LocalDensity.current.fontScale
            val look = store.state.collectAsState().value ?: Appearance()
            EnsydoTheme(look) {
                dark = LocalColors.current.dark
                fontScale = LocalDensity.current.fontScale
                rows = LocalRowDensity.current
                reduced = LocalMotion.current.reduced
                SettingsContent(look, remember { Chrome() }, store::update)
            }
        }
    }

    private fun stored(key: String) = prefs.getString(key, null)

    // @feature:settings.theme
    @Test
    fun choosingTheThemeAppliesItAndKeepsIt() {
        show()
        assertFalse(dark)
        rule.onNodeWithTag("settings-theme-dark").performClick()
        rule.waitForIdle()
        assertEquals(ThemeChoice.DARK, store.state.value?.theme)
        assertTrue(dark)
        await { stored(AppearanceStore.THEME) == "dark" }
        rule.onNodeWithTag("settings-theme-light").performClick()
        rule.waitForIdle()
        assertFalse(dark)
        await { stored(AppearanceStore.THEME) == "light" }
    }

    // @feature:settings.density
    @Test
    fun choosingTheDensitySpacesTheRows() {
        show()
        rule.onNodeWithTag("settings-density-compact").performClick()
        rule.waitForIdle()
        assertEquals(DensityChoice.Compact, rows)
        assertEquals(RowDensity.compactTop, rows.top)
        rule.onNodeWithTag("settings-density-roomy").performClick()
        rule.waitForIdle()
        assertEquals(DensityChoice.Roomy, store.state.value?.density)
        await { stored(AppearanceStore.DENSITY) == "roomy" }
    }

    // @feature:settings.text-size
    @Test
    fun choosingTheTextSizeScalesTheText() {
        show()
        assertEquals(baseFontScale, fontScale, 0.0001f)
        rule.onNodeWithTag("settings-text-size").performClick()
        rule.onNodeWithTag("settings-text-size-xlarge").performClick()
        rule.waitForIdle()
        assertEquals(TextSizeChoice.XLarge, store.state.value?.textSize)
        assertEquals(baseFontScale * TextScale.xlarge, fontScale, 0.0001f)
        assertEquals(0, count("settings-text-size-dialog"))
        rule.onNodeWithTag("settings-text-size-value", useUnmergedTree = true).assertTextEquals("Extra large")
        await { stored(AppearanceStore.TEXT_SIZE) == "xlarge" }
    }

    // @feature:settings.animations
    @Test
    fun turningAnimationsOffMakesThemInstant() {
        show()
        assertFalse(reduced)
        rule.onNodeWithTag("settings-animations").performClick()
        rule.onNodeWithTag("settings-animations-off").performClick()
        rule.waitForIdle()
        assertEquals(AnimationsChoice.Off, store.state.value?.animations)
        assertTrue(reduced)
        await { stored(AppearanceStore.ANIMATIONS) == "off" }
        rule.onNodeWithTag("settings-animations").performClick()
        rule.onNodeWithTag("settings-animations-system").performClick()
        rule.waitForIdle()
        assertFalse(reduced)
    }

    // @feature:settings.theme
    @Test
    fun aStartReadsWhatThisDeviceKept() {
        prefs.edit()
            .putString(AppearanceStore.THEME, "dark")
            .putString(AppearanceStore.DENSITY, "compact")
            .putString(AppearanceStore.TEXT_SIZE, "small")
            .putString(AppearanceStore.ANIMATIONS, "off")
            .commit()
        assertNull(store.state.value)
        store.load()
        val end = System.nanoTime() + 10_000_000_000L
        while (store.state.value == null) {
            check(System.nanoTime() < end) { "timed out" }
            Thread.sleep(5)
        }
        assertEquals(
            Appearance(ThemeChoice.DARK, DensityChoice.Compact, TextSizeChoice.Small, AnimationsChoice.Off),
            store.state.value,
        )
    }

    // @feature:settings.theme
    @Test
    fun anUnknownValueIsTheDefault() {
        prefs.edit().putString(AppearanceStore.THEME, "sepia").commit()
        assertEquals(Appearance(), AppearanceStore.read(prefs))
    }

    // A theme picked in the account sheet before this store kept it is still the theme.
    // @feature:settings.theme
    @Test
    fun aThemeKeptBeforeIsTakenOver() {
        val legacy = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("ensydo-test", Context.MODE_PRIVATE)
        legacy.edit().clear().putString(AppearanceStore.LEGACY_THEME, "dark").commit()
        assertEquals(ThemeChoice.DARK, AppearanceStore.read(prefs, legacy).theme)
        // Picked here since: this store's wins.
        prefs.edit().putString(AppearanceStore.THEME, "light").commit()
        assertEquals(ThemeChoice.LIGHT, AppearanceStore.read(prefs, legacy).theme)
    }

    // The account sheet and Settings write the same store; the system hears of a new theme only.
    // @feature:settings.theme
    @Test
    fun aNewThemeIsHandedToTheSystem() {
        val told = java.util.concurrent.CopyOnWriteArrayList<String>()
        val s = AppearanceStore(themed = { told += it }) { prefs }
        s.update { it.copy(theme = ThemeChoice.DARK) }
        s.update { it.copy(density = DensityChoice.Roomy) }
        s.update { it.copy(theme = ThemeChoice.SYSTEM) }
        await { stored(AppearanceStore.THEME) == "system" && told.size == 2 }
        Thread.sleep(50)
        assertEquals(listOf(ThemeChoice.DARK, ThemeChoice.SYSTEM), told.toList())
    }

    /** The Sidebar's switches show the core's values; a tap asks for the other value of that field. */
    // @feature:lists.progress
    @Test
    @Config(qualifiers = "w412dp-h1600dp-xxhdpi")
    fun theSidebarSwitchesFlipTheSyncedSettings() {
        val told = mutableListOf<Pair<String, Boolean>>()
        rule.setContent {
            EnsydoTheme(Appearance()) {
                SettingsContent(
                    Appearance(),
                    remember { Chrome() },
                    store::update,
                    sidebar = SidebarPrefs(counts = true, progress = false),
                    onSidebar = { field, on -> told += field to on },
                )
            }
        }
        rule.onNodeWithTag("settings-show-counts").assertIsOn()
        rule.onNodeWithTag("settings-show-progress").assertIsOff()
        rule.onNodeWithTag("settings-show-progress").performClick()
        rule.onNodeWithTag("settings-show-counts").performClick()
        rule.waitForIdle()
        assertEquals(listOf("showProgress" to true, "showCounts" to false), told)
        // Flipped at once, before the core's value comes back.
        rule.onNodeWithTag("settings-show-progress").assertIsOn()
        rule.onNodeWithTag("settings-show-counts").assertIsOff()
    }

    /** Before the core has Browse there's nothing to show the switches from. */
    @Test
    @Config(qualifiers = "w412dp-h1600dp-xxhdpi")
    fun noSidebarGroupWithoutTheCoresValues() {
        show()
        assertEquals(1, count("settings-animations"))
        assertEquals(0, count("settings-show-counts"))
    }

    // @feature:account.change-password
    // @feature:account.email-confirm
    @Test
    fun signedInTheAccountSectionComesBeforeAppearance() {
        rule.setContent {
            EnsydoTheme(Appearance()) {
                SettingsContent(Appearance(), remember { Chrome() }, store::update) {
                    Text("Account", Modifier.testTag("account-slot"))
                }
            }
        }
        val account = rule.onNodeWithTag("account-slot").fetchSemanticsNode().boundsInRoot
        val appearance = rule.onNodeWithTag("settings-appearance").fetchSemanticsNode().boundsInRoot
        assertTrue(account.bottom <= appearance.top)
    }
}
