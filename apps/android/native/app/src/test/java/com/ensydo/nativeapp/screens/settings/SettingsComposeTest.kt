package com.ensydo.nativeapp.screens.settings

import android.content.Context
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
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
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.TextSizeChoice
import com.ensydo.nativeapp.ui.ThemeChoice
import com.ensydo.nativeapp.ui.pageTokens
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.DarkGraphiteColors
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.LightPaperColors
import com.ensydo.nativeapp.ui.tokens.RowDensity
import com.ensydo.nativeapp.ui.tokens.TextScale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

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
    private var page = Color.Unspecified
    private val sent = mutableListOf<Pair<String, Any>>()

    @Before
    fun clear() {
        prefs.edit().clear().commit()
    }

    private fun show(synced: SettingsModel? = null) {
        rule.setContent {
            baseFontScale = LocalDensity.current.fontScale
            val look = store.state.collectAsState().value ?: Appearance()
            EnsydoTheme(look) {
                dark = LocalColors.current.dark
                fontScale = LocalDensity.current.fontScale
                rows = LocalRowDensity.current
                reduced = LocalMotion.current.reduced
                page = LocalColors.current.background
                SettingsContent(look, synced, remember { Chrome() }, store::update, onSync = { k, v -> sent += k to v })
            }
        }
    }

    private fun stored(key: String) = prefs.getString(key, null)

    /** Scrolls the page until the node tagged [tag] is on screen (a lazy list composes only what shows). */
    private fun scrollTo(tag: String) {
        rule.onNode(hasScrollToNodeAction()).performScrollToNode(hasTestTag(tag))
    }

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
        rule.onNodeWithTag("settings-animations").performScrollTo().performClick()
        rule.onNodeWithTag("settings-animations-off").performClick()
        rule.waitForIdle()
        assertEquals(AnimationsChoice.Off, store.state.value?.animations)
        assertTrue(reduced)
        await { stored(AppearanceStore.ANIMATIONS) == "off" }
        rule.onNodeWithTag("settings-animations").performScrollTo().performClick()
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

    // @feature:account.change-password
    // @feature:account.email-confirm
    @Test
    fun signedInTheAccountIsOnPrivacyAndSecurity() {
        rule.setContent {
            EnsydoTheme(Appearance()) {
                SettingsContent(Appearance(), null, remember { Chrome() }, store::update, page = "privacy") {
                    Text("Account", Modifier.testTag("account-slot"))
                }
            }
        }
        rule.onNodeWithTag("account-slot").assertExists()
        rule.onNodeWithTag("not-yet").assertDoesNotExist()
    }

    // @feature:settings.theme
    @Test
    fun aPageColourGoesToTheCoreAndTheThemeFollowsTheCopy() {
        show(SettingsModel(lightBackground = "white"))
        assertEquals(LightColors.background, page)
        rule.onNodeWithTag("settings-background-paper").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("lightBackground" to "paper"), sent)
        // What the core publishes after it: the device's copy, which the theme applies at once.
        store.followPages("paper", "graphite")
        await { page == LightPaperColors.background }
        await { stored(AppearanceStore.LIGHT_BACKGROUND) == "paper" && stored(AppearanceStore.DARK_BACKGROUND) == "graphite" }
        rule.onNodeWithTag("settings-theme-dark").performClick()
        await { page == DarkGraphiteColors.background }
        // The device's own choices stay.
        assertEquals(ThemeChoice.DARK, store.state.value?.theme)
    }

    // @feature:settings.theme
    @Test
    fun anUnknownPageColourIsTheDefault() {
        assertEquals(LightColors, pageTokens(false, "sepia"))
        assertEquals(DarkColors, pageTokens(true, null))
        prefs.edit().putString(AppearanceStore.DARK_BACKGROUND, "charcoal").commit()
        assertEquals("charcoal", AppearanceStore.read(prefs).darkBackground)
        assertEquals("white", AppearanceStore.read(prefs).lightBackground)
    }

    // @feature:settings.sidebar-counts
    @Test
    fun theSidebarSwitchesGoToTheCore() {
        show(SettingsModel(showCounts = true, showProgress = false))
        scrollTo("settings-show-progress")
        rule.onNodeWithTag("settings-show-counts").assertIsOn()
        rule.onNodeWithTag("settings-show-counts").performClick()
        rule.onNodeWithTag("settings-show-progress").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("showCounts" to false, "showProgress" to true), sent)
        // Nothing shown ahead of the core: still as it published.
        rule.onNodeWithTag("settings-show-counts").assertIsOn()
    }

    // @feature:settings.swipe-actions
    @Test
    fun aSwipeChoiceGoesToTheCore() {
        show(
            SettingsModel(
                swipeRight = "complete",
                swipeLeft = "select",
                swipeOptions = listOf("select", "complete", "delete", "today", "tomorrow", "date", "menu", "none"),
            ),
        )
        scrollTo("settings-swipe-left")
        rule.onNodeWithTag("settings-swipe-left-value", useUnmergedTree = true).assertTextEquals("Select")
        rule.onNodeWithTag("settings-swipe-right").performClick()
        rule.onNodeWithTag("settings-swipe-right-delete").performClick()
        rule.waitForIdle()
        assertEquals(listOf<Pair<String, Any>>("swipeRight" to "delete"), sent)
        assertEquals(0, count("settings-swipe-right-dialog"))
    }

    // @feature:settings.notes-view
    @Test
    fun theNotesViewIsShownOrHiddenOnThisDevice() {
        show(SettingsModel())
        scrollTo("settings-notes-view")
        rule.onNodeWithTag("settings-notes-view").assertIsOn()
        rule.onNodeWithTag("settings-notes-view").performClick()
        rule.waitForIdle()
        assertEquals(false, store.state.value?.notesView)
        rule.onNodeWithTag("settings-notes-view").assertIsOff()
        await { !prefs.getBoolean(AppearanceStore.NOTES_VIEW, true) }
        // Not synced: nothing went to the core.
        assertEquals(emptyList<Pair<String, Any>>(), sent)
    }

    // @feature:settings.theme
    @Test
    fun theSyncedGroupsWaitForTheCore() {
        show(null)
        assertEquals(0, count("settings-background"))
        assertEquals(0, count("settings-show-counts"))
        assertEquals(1, count("settings-theme"))
    }

    // @feature:settings.accent
    @Test
    fun noAccentPickerAndTheBrandAccent() {
        var primary = Color.Unspecified
        rule.setContent {
            EnsydoTheme {
                primary = LocalColors.current.primary
                SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, {})
            }
        }
        rule.waitForIdle()
        assertEquals(0, count("settings-accent"))
        assertEquals(LightColors.primary, primary)
    }

    /** Appearance › Bottom bar: one select per place over the core's choices; a pick goes to the bar's model. */
    // @feature:settings.bottom-bar
    @Test
    fun theBottomBarPicksWhatEachPlaceOpens() {
        val work = BarChoice("list-1", ChoiceKind.List, name = "Work")
        val bar = BarModel(
            BarModel.START.places,
            (BarModel.START.places + work).map { BarRow(it, null, if (it == work) "lists" else "places", 0) },
        )
        val picked = mutableListOf<Pair<Int, String>>()
        rule.setContent {
            EnsydoTheme(Appearance()) {
                SettingsContent(Appearance(), null, remember { Chrome() }, store::update, page = "appearance", bar = bar, onBarPick = { i, v -> picked += i to v })
            }
        }
        rule.waitForIdle()
        scrollTo("bar-slot-3")
        rule.onNodeWithTag("bar-slot-1-value", useUnmergedTree = true).assertTextEquals("Today")
        rule.onNodeWithTag("bar-slot-3").performClick()
        rule.onNodeWithTag("bar-slot-3-list-1").performClick()
        rule.waitForIdle()
        assertEquals(listOf(3 to "list-1"), picked)
    }

    // @feature:tasks.detail-actions
    @Test
    fun theDetailActionSwitchesGoToTheCore() {
        val switched = mutableListOf<Pair<String, Boolean>>()
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    SettingsModel(detailOptions = listOf("due", "deadline", "pin"), detailShown = listOf("due")),
                    remember { Chrome() },
                    store::update,
                    page = "appearance",
                    onDetailAction = { id, on -> switched += id to on },
                )
            }
        }
        scrollTo("detail-actions-toggle")
        rule.onNodeWithText("1 shown").assertExists()
        rule.onNodeWithTag("detail-action-due").assertDoesNotExist()
        rule.onNodeWithTag("detail-actions-toggle").performClick()
        scrollTo("detail-action-pin")
        rule.onNodeWithTag("detail-action-due").assertIsOn()
        rule.onNodeWithTag("detail-action-pin").performClick()
        rule.onNodeWithTag("detail-action-due").performClick()
        rule.waitForIdle()
        assertEquals(listOf("pin" to true, "due" to false), switched)
        // Nothing shown ahead of the core.
        rule.onNodeWithTag("detail-action-due").assertIsOn()
    }

    /** Titles for links (Settings › Privacy): this phone's switch, on by default; switching it goes to this phone's setting, not the synced ones. */
    // @feature:tasks.link-titles
    @Test
    fun titlesForLinksIsOnAndTheSwitchTurnsItOff() {
        val switched = mutableListOf<Boolean>()
        rule.setContent {
            EnsydoTheme {
                SettingsContent(Appearance(), SettingsModel(), remember { Chrome() }, store::update, onSync = { k, v -> sent += k to v }, page = "privacy", linkTitles = true, onLinkTitles = { switched += it })
            }
        }
        scrollTo("settings-link-titles")
        rule.onNodeWithTag("settings-link-titles").assertIsOn()
        rule.onNodeWithText("the phone itself opens the page", substring = true).assertExists()
        rule.onNodeWithTag("settings-link-titles").performClick()
        rule.waitForIdle()
        assertEquals(listOf(false), switched)
        assertEquals(emptyList<Pair<String, Any>>(), sent)
    }

    /** Subtask, Comment and Activity are offered and counted too, as on the web (hkuvXXNi). */
    // @feature:tasks.detail-actions
    @Test
    fun subtaskCommentAndActivityAreOfferedAsOnTheWeb() {
        val switched = mutableListOf<Pair<String, Boolean>>()
        rule.setContent {
            EnsydoTheme {
                SettingsContent(
                    Appearance(),
                    SettingsModel(detailOptions = listOf("due", "subtask", "comment", "activity", "pin"), detailShown = listOf("due", "subtask", "comment")),
                    remember { Chrome() },
                    store::update,
                    page = "appearance",
                    onDetailAction = { id, on -> switched += id to on },
                )
            }
        }
        scrollTo("detail-actions-toggle")
        rule.onNodeWithText("3 shown").assertExists()
        rule.onNodeWithTag("detail-actions-toggle").performClick()
        scrollTo("detail-action-pin")
        rule.onNodeWithTag("detail-action-due").assertIsOn()
        rule.onNodeWithTag("detail-action-subtask").assertIsOn()
        rule.onNodeWithTag("detail-action-comment").assertIsOn()
        rule.onNodeWithTag("detail-action-activity").assertIsOff()
        rule.onNodeWithTag("detail-action-activity").performClick()
        rule.onNodeWithTag("detail-action-subtask").performClick()
        rule.waitForIdle()
        assertEquals(listOf("activity" to true, "subtask" to false), switched)
    }
}
