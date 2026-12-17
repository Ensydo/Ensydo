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
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list's Share sheet at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots: its title and line, the address field, two invitations that went out from it
 * (to an account, by email), and a server that can't send email with its address to copy.
 */
// @feature:share.invite @feature:share.invite-by-email
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListShareScreenshotTest {
    private val state = ListInviteState(
        sent = listOf(Sent("sam@example.com", SentVia.Account), Sent("ada@example.com", SentVia.Email)),
        noMail = "kim@example.com",
    )

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    ListShareHead("Groceries")
                    ListInviteContent(state, "https://tasks.example.com", onAdd = {}, onType = {}, onAnswer = {}, modifier = ListInvitePadding)
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("list-share-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("list-share-dark")
}
