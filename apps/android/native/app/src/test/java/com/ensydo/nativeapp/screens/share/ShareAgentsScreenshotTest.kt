package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.settings.AgentRow
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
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
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    ListShareHead("Groceries")
                    Column(ListInvitePadding) {
                        ListInviteContent(ListInviteState(), null, onAdd = {}, onType = {}, onAnswer = {}, showSent = false)
                        ShareAgentsContent(agents, busy = false, failed = false, onAdd = {}, modifier = Modifier.padding(top = 16.dp))
                        SharePeopleContent(people, onDetails = {}, onAsk = {}, onRemove = {}, onWithdraw = {}, modifier = Modifier.padding(top = 16.dp))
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
