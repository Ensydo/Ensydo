package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.ListProgress
import com.ensydo.nativeapp.core.BrowseSmart
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Browse at the phone's 412 dp, light and dark, with the lists' progress pies on (empty, a
 * third, half, all done; coloured and grey), a count beside one and Chores current, against
 * app/screenshots.
 */
// @feature:lists.progress
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BrowseScreenshotTest {
    private val browse = BrowseModel(
        inbox = BrowsePlace("in", "Inbox", 0, 2),
        areas = listOf(
            BrowseArea(
                "home",
                "Home",
                false,
                listOf(
                    BrowsePlace("garden", "Garden", 0, 0, color = "green", progress = pie(333)),
                    BrowsePlace("chores", "Chores", 2, 1, color = "orange", progress = pie(500)),
                ),
            ),
            BrowseArea(
                "work",
                "Work",
                false,
                listOf(
                    BrowsePlace("launch", "Launch", 0, 0, color = "blue", progress = pie(1000)),
                    BrowsePlace("ideas", "Ideas", 0, 0, progress = pie(0)),
                    BrowsePlace("reading", "Reading", 0, 0, color = "hue:300:soft", progress = pie(750)),
                ),
            ),
        ),
        headings = true,
        smart = listOf(BrowseSmart("today", 1, 3), BrowseSmart("upcoming", 0, 0)),
        showProgress = true,
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                val scope = rememberCoroutineScope()
                val cards = remember { BarCardState(scope).apply { browseH = 2400f } }
                BrowseCard(UiState(browse = browse, spaceId = "chores"), remember { Chrome() }, cards, Place.Inbox, onOpenInbox = {}, onOpenList = {})
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("browse-progress-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("browse-progress-dark")
}

/** A pie as the core gives it for share [thousandths]/1000. */
private fun pie(thousandths: Int) = ListProgress(thousandths, (thousandths + 5) / 10, thousandths >= 1000)
