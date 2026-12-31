package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.settings.AgentRow
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SheetGroups
import com.ensydo.nativeapp.ui.SheetSurface
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A list's Share sheet with the user's agents to add ("Your agents": Claude and an unnamed one) at the phone's 412 dp, light and dark. */
// @feature:share.agents
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareAgentsScreenshotTest {
    private val people = SharePeopleState(people = SharePeople.parse(SharePeopleFixtures.owner()))
    private val agents = listOf(AgentRow("a2", "Claude", emptyList(), null), AgentRow("a3", "", emptyList(), null))

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                SheetSurface {
                    ListShareHead("Groceries") {}
                    SheetGroups {
                        ListInviteContent(ListInviteState(), null, onAdd = {}, onType = {}, onAnswer = {}, showSent = false)
                        ShareAgentsContent(agents, busy = false, failed = false, onAdd = {})
                        SharePeopleContent(people, onDetails = {}, onAsk = {}, onRemove = {}, onWithdraw = {})
                    }
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("share-agents-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("share-agents-dark")
}
