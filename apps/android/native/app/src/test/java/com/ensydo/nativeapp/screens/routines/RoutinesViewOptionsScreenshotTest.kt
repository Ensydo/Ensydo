package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * The Routines page with the View menu's Description on and the menu open over it (Group by,
 * Days, Description, as the web's `RoutinesViewChoices`), at the phone's 412 dp
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew).
 */
class RoutinesViewOptionsScreenshotTest : NotesComposeTest() {
    private fun described(view: RoutinesView): RoutinesModel {
        val m = sampleRoutines(view)
        val said = listOf("Before breakfast, 10 minutes", "At least a page")
        var i = 0
        return m.copy(groups = m.groups.map { g -> g.copy(routines = g.routines.map { r -> r.copy(description = said.getOrNull(i++)) }) })
    }

    private fun shot(name: String, view: RoutinesView, menu: Boolean) {
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    var open by remember { mutableStateOf(false) }
                    RoutinesContent(
                        ScreenState.Ready(described(view)),
                        remember { Chrome() },
                        rememberLazyListState(),
                        onView = { open = true },
                        viewMenu = {
                            RoutinesViewMenu(open, view, onDismiss = { open = false }, RoutinesDays.Auto, {}, RoutinesGroupBy.Category, {}, true, {}, onLegend = {}) {}
                        },
                    ) {}
                }
            }
        }
        if (menu) rule.onNodeWithTag("view-options").performClick()
        rule.waitForIdle()
        captureScreenRoboImage("screenshots/$name.png")
    }

    // @feature:habits.description
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun menuLight() = shot("routines-view-options-light", RoutinesView.Table, menu = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun menuDark() = shot("routines-view-options-dark", RoutinesView.Table, menu = true)

    // @feature:habits.description
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun cardsLight() = shot("routines-descriptions-light", RoutinesView.Week, menu = false)
}
