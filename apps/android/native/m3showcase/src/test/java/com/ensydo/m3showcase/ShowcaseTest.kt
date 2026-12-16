package com.ensydo.m3showcase

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.background
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@OptIn(ExperimentalRoborazziApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h915dp-xhdpi")
class ShowcaseTest {
    @get:Rule val rule = createComposeRule()
    private val out = System.getProperty("showcaseOut") ?: "build/showcase"

    private fun shot(name: String, dark: Boolean, act: () -> Unit = {}, content: @Composable () -> Unit) {
        rule.setContent {
            StockTheme(dark) { Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { content() } }
        }
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        act()
        rule.mainClock.advanceTimeBy(1000)
        captureScreenRoboImage("$out/$name-stock-${if (dark) "dark" else "light"}.png")
    }


    @Test fun list_light() = shot("01-list", false) { ListScreen() }
    @Test fun list_dark() = shot("01-list", true) { ListScreen() }
    @Test fun listCollapsed_light() = shot("01b-list-collapsed", false, { collapse() }) { ListScreen() }
    @Test fun listCollapsed_dark() = shot("01b-list-collapsed", true, { collapse() }) { ListScreen() }
    private fun collapse() { rule.onNodeWithTag("list").performTouchInput { swipeUp(startY = bottom - 50f, endY = top + 50f) } }

    private fun drag(dx: Float) { rule.onNodeWithTag("swipe").performTouchInput { down(center); moveBy(Offset(dx / 2, 0f)); moveBy(Offset(dx / 2, 0f)) } }
    @Test fun swipeRight_light() = shot("02-swipe-right", false, { drag(320f) }) { ListScreen(swipeRow = { SwipeRow(it) }) }
    @Test fun swipeRight_dark() = shot("02-swipe-right", true, { drag(320f) }) { ListScreen(swipeRow = { SwipeRow(it) }) }
    @Test fun swipeLeft_light() = shot("02b-swipe-left", false, { drag(-320f) }) { ListScreen(swipeRow = { SwipeRow(it) }) }
    @Test fun swipeLeft_dark() = shot("02b-swipe-left", true, { drag(-320f) }) { ListScreen(swipeRow = { SwipeRow(it) }) }


    @Test fun nav_light() = shot("04-nav", false) { ListScreen(bottomBar = { BottomNav() }) }
    @Test fun nav_dark() = shot("04-nav", true) { ListScreen(bottomBar = { BottomNav() }) }
    @Test fun drawer_light() = shot("04b-drawer", false) { DrawerScreen() }
    @Test fun drawer_dark() = shot("04b-drawer", true) { DrawerScreen() }

    @Test fun date_light() = shot("05-date", false) { DateScreen() }
    @Test fun date_dark() = shot("05-date", true) { DateScreen() }
    @Test fun time_light() = shot("05b-time", false) { TimeScreen() }
    @Test fun time_dark() = shot("05b-time", true) { TimeScreen() }
    @Test fun menu_light() = shot("05c-menu", false) { MenuScreen() }
    @Test fun menu_dark() = shot("05c-menu", true) { MenuScreen() }
    @Test fun options_light() = shot("05d-listoptions", false) { ListOptionsSheet() }
    @Test fun options_dark() = shot("05d-listoptions", true) { ListOptionsSheet() }

    @Test fun search_light() = shot("06-search", false) { SearchScreen() }
    @Test fun search_dark() = shot("06-search", true) { SearchScreen() }
    @Test fun snackbar_light() = shot("06b-snackbar", false) { SnackbarScreen() }
    @Test fun snackbar_dark() = shot("06b-snackbar", true) { SnackbarScreen() }
    @Test fun quickadd_light() = shot("06c-quickadd", false) { QuickAddScreen() }
    @Test fun quickadd_dark() = shot("06c-quickadd", true) { QuickAddScreen() }
    @Test fun fab_light() = shot("06d-fab", false) { FabScreen() }
    @Test fun fab_dark() = shot("06d-fab", true) { FabScreen() }
    @Test fun toolbar_light() = shot("07-toolbar", false) { ToolbarScreen(false) }
    @Test fun toolbar_dark() = shot("07-toolbar", true) { ToolbarScreen(false) }
    @Test fun toolbarFab_light() = shot("07b-toolbar-fab", false) { ToolbarScreen(true) }
    @Test fun toolbarFab_dark() = shot("07b-toolbar-fab", true) { ToolbarScreen(true) }

    private fun sshot(name: String, dark: Boolean, act: () -> Unit = {}, content: @Composable () -> Unit) {
        rule.setContent {
            StyledTheme(dark) { Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) { content() } }
        }
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        act()
        rule.mainClock.advanceTimeBy(1000)
        captureScreenRoboImage("$out/$name-styled-${if (dark) "dark" else "light"}.png")
    }
    @Test fun s01List_light() = sshot("01-list", false) { SListScreen() }
    @Test fun s01List_dark() = sshot("01-list", true) { SListScreen() }
    @Test fun s01bListCollapsed_light() = sshot("01b-list-collapsed", false, { collapse() }) { SListScreen() }
    @Test fun s01bListCollapsed_dark() = sshot("01b-list-collapsed", true, { collapse() }) { SListScreen() }
    @Test fun s02SwipeRight_light() = sshot("02-swipe-right", false, { drag(320f) }) { SListScreen(swipeRow = { SSwipeRow(it) }) }
    @Test fun s02SwipeRight_dark() = sshot("02-swipe-right", true, { drag(320f) }) { SListScreen(swipeRow = { SSwipeRow(it) }) }
    @Test fun s02bSwipeLeft_light() = sshot("02b-swipe-left", false, { drag(-320f) }) { SListScreen(swipeRow = { SSwipeRow(it) }) }
    @Test fun s02bSwipeLeft_dark() = sshot("02b-swipe-left", true, { drag(-320f) }) { SListScreen(swipeRow = { SSwipeRow(it) }) }
    @Test fun s04Nav_light() = sshot("04-nav", false) { SNavScreen() }
    @Test fun s04Nav_dark() = sshot("04-nav", true) { SNavScreen() }
    @Test fun s05Date_light() = sshot("05-date", false) { SDateScreen() }
    @Test fun s05Date_dark() = sshot("05-date", true) { SDateScreen() }
    @Test fun s05bTime_light() = sshot("05b-time", false) { STimeScreen() }
    @Test fun s05bTime_dark() = sshot("05b-time", true) { STimeScreen() }
    @Test fun s05cMenu_light() = sshot("05c-menu", false) { SMenuScreen() }
    @Test fun s05cMenu_dark() = sshot("05c-menu", true) { SMenuScreen() }
    @Test fun s05dListoptions_light() = sshot("05d-listoptions", false) { SListOptionsScreen() }
    @Test fun s05dListoptions_dark() = sshot("05d-listoptions", true) { SListOptionsScreen() }
    @Test fun s06Search_light() = sshot("06-search", false) { SSearchScreen() }
    @Test fun s06Search_dark() = sshot("06-search", true) { SSearchScreen() }
    @Test fun s06bSnackbar_light() = sshot("06b-snackbar", false) { SSnackbarScreen() }
    @Test fun s06bSnackbar_dark() = sshot("06b-snackbar", true) { SSnackbarScreen() }
    @Test fun s06cQuickadd_light() = sshot("06c-quickadd", false) { SQuickAddScreen() }
    @Test fun s06cQuickadd_dark() = sshot("06c-quickadd", true) { SQuickAddScreen() }
    @Test fun s06dFab_light() = sshot("06d-fab", false) { SFabScreen() }
    @Test fun s06dFab_dark() = sshot("06d-fab", true) { SFabScreen() }
    @Test fun s07Toolbar_light() = sshot("07-toolbar", false) { SToolbarScreen(false) }
    @Test fun s07Toolbar_dark() = sshot("07-toolbar", true) { SToolbarScreen(false) }
    @Test fun s07bToolbarFab_light() = sshot("07b-toolbar-fab", false) { SToolbarScreen(true) }
    @Test fun s07bToolbarFab_dark() = sshot("07b-toolbar-fab", true) { SToolbarScreen(true) }
}
