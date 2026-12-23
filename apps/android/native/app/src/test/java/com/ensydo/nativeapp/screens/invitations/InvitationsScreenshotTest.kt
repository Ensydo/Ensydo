package com.ensydo.nativeapp.screens.invitations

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
import com.ensydo.nativeapp.screens.settings.OwnProfile
import com.ensydo.nativeapp.screens.settings.ProfileSettings
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The invitations at the phone's 412 dp, light and dark, against app/screenshots, from the core's
 * sample (invitations.json): Bob's invitation as the banner, both in the list Browse and the
 * banner's sheet show, and the name asked before accepting; Settings › Profile's name.
 */
// @feature:share.invitations @feature:share.name-prompt @feature:account.profile
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InvitationsScreenshotTest {
    private val sample = InvitationsModel.parse(JSONObject(javaClass.getResource("/invitations.json")!!.readText())).let { m ->
        m.copy(invitations = m.invitations.map { it.copy(list = if (it.kind == InviteKind.List) "Groceries" else "Garden", canAccept = true) })
    }
    private val none = InvitationActions({}, {}, {})

    private fun capture(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background)) {
                Column(Modifier.padding(top = 24.dp)) {
                    InvitationBannerContent(InvitationsState(sample.copy(invitations = sample.invitations.take(1))), none, Modifier.padding(horizontal = 12.dp))
                    InvitationList(InvitationsState(sample), none, Modifier.padding(16.dp))
                    ProfileSettings(OwnProfile(name = "Alice"), {}, Modifier.padding(top = 8.dp))
                }
                val r = EnsydoTokens.radius.sheet
                Column(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                        .background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp),
                ) {
                    NameSheetContent(sample.invitations.first(), sample.nameGuess, busy = false, onSave = {}, onSkip = {})
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("invitations-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("invitations-dark")
}
