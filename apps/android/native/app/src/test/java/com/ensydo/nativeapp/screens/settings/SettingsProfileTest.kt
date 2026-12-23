package com.ensydo.nativeapp.screens.settings

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.account.SafetyCodeSection
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Settings › Profile: the name, the picture or letters and colour, and the safety code where the share sheet's hint says it is (as on the web). */
@Config(qualifiers = "w412dp-h900dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsProfileTest : NotesComposeTest() {
    private var asked = 0
    private val changes = mutableListOf<ProfileChange>()

    private val alice = OwnProfile(
        name = "Alice",
        avatar = CardAssignee("me", "Alice", true, "blue", "A"),
        colors = listOf("red", "teal", "gray"),
    )

    private fun show(profile: OwnProfile? = alice, account: Boolean = true) = rule.setContent {
        EnsydoTheme {
            SettingsContent(
                Appearance(),
                SettingsModel(profile = profile),
                remember { Chrome() },
                {},
                page = "profile",
                onProfile = { changes += it },
                safetyCode = if (account) ({ SafetyCodeSection("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8") { asked++ } }) else null,
            )
        }
    }

    // @feature:account.safety-code
    @Test
    fun mySafetyCodeIsUnderMyName() {
        show()
        rule.onNodeWithTag("profile-name").assertIsDisplayed()
        rule.onNodeWithText("Your safety code").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("d1db 3b5d 5fda 7e21 285e 6501 646b 00e8").assertIsDisplayed()
        rule.runOnIdle { assertEquals("asks the core for it", 1, asked) }
    }

    // @feature:account.safety-code
    @Test
    fun aLocalProfileHasNoSafetyCode() {
        show(account = false)
        rule.onNodeWithTag("my-fingerprint").assertDoesNotExist()
    }

    // @feature:account.profile
    @Test
    fun theLettersAndTheirColourShowAndSave() {
        show()
        rule.onNodeWithTag("profile-avatar").assertIsDisplayed()
        rule.onNodeWithTag("profile-shows-letters").assertIsSelected()
        rule.onNodeWithTag("profile-color-default").assertIsSelected()
        rule.onRoot().captureRoboImage("screenshots/settings-profile-light.png")
        rule.onNodeWithTag("profile-color-teal").performScrollTo().performClick()
        rule.onNodeWithTag("profile-letters").performTextReplacement("al")
        rule.onNodeWithTag("profile-letters").performImeAction()
        rule.runOnIdle {
            assertEquals(listOf(ProfileChange("color", "teal"), ProfileChange("initials", "al")), changes)
        }
    }

    // @feature:account.profile
    @Test
    fun theNameSavesWhenDone() {
        show()
        rule.onNodeWithTag("profile-name").performTextReplacement("Ally")
        rule.onNodeWithTag("profile-name").performImeAction()
        rule.runOnIdle { assertEquals(listOf(ProfileChange("name", "Ally")), changes) }
    }

    // @feature:account.profile
    @Test
    fun withoutAProfileYetOnlyTheNameShowsOff() {
        show(profile = null)
        rule.onNodeWithTag("profile-name").assertIsNotEnabled()
        rule.onNodeWithTag("profile-shows").assertDoesNotExist()
        rule.onNodeWithTag("profile-colors").assertDoesNotExist()
    }

    // @feature:account.profile
    @Test
    fun pictureBringsTheKeptOneBackAndLettersTakesItOff() {
        val kept = "data:image/webp;base64,UklGRg=="
        show(alice.copy(ownAvatar = kept))
        rule.onNodeWithTag("profile-shows-picture").performClick()
        rule.runOnIdle { assertEquals(listOf(ProfileChange("avatar", kept)), changes) }
    }

    // @feature:account.profile
    @Test
    fun aProfileWithAPictureOffersToChangeIt() {
        show(alice.copy(hasPicture = true))
        rule.onNodeWithTag("profile-shows-picture").assertIsSelected()
        rule.onNodeWithText("Change picture").assertIsDisplayed()
        rule.onNodeWithTag("profile-letters").assertDoesNotExist()
        rule.onNodeWithTag("profile-shows-letters").performClick()
        rule.runOnIdle { assertEquals(listOf(ProfileChange("avatar", null)), changes) }
    }

    // @feature:account.profile
    @Test
    fun pictureWithoutOneOnlyOffersTheUpload() {
        show()
        rule.onNodeWithTag("profile-shows-picture").performClick()
        rule.onNodeWithText("Upload picture").assertIsDisplayed()
        rule.runOnIdle { assertTrue("nothing saved yet", changes.isEmpty()) }
    }

    @Test
    fun theCoresProfileIsRead() {
        val json = JSONObject(
            """{"profile":{"name":"Alice","initials":"AL","color":"teal","avatar":{"picture":null,"color":"teal","letters":"AL"}},
               "ownAvatar":"data:image/webp;base64,AA","profileColors":["red","gray"]}""",
        )
        val p = OwnProfile.parse(json)!!
        assertEquals("Alice", p.name)
        assertEquals("AL", p.initials)
        assertEquals("teal", p.color)
        assertEquals("AL", p.avatar.letters)
        assertEquals(false, p.hasPicture)
        assertEquals("data:image/webp;base64,AA", p.ownAvatar)
        assertEquals(listOf("red", "gray"), p.colors)
        assertNull(OwnProfile.parse(JSONObject("""{"ownAvatar":null}""")))
    }

    @Test
    fun aChangeIsTheCoresEvent() {
        val e = ProfileChange("avatar", null).event(5)
        assertEquals("updateProfile", e.getString("event"))
        assertTrue(e.getJSONObject("changes").isNull("avatar"))
        assertEquals("teal", ProfileChange("color", "teal").event(5).getJSONObject("changes").getString("color"))
    }

    @Test
    fun aPictureIsShrunkToASmallSquare() {
        val big = Bitmap.createBitmap(900, 600, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(20, 120, 200)) }
        val url = AvatarPicture.shrink(big)!!
        assertTrue(url, url.startsWith("data:image/webp;base64,"))
        assertTrue(url.length <= AvatarPicture.MAX_LENGTH)
    }

    /** A photo the camera held upright, read where BitmapFactory doesn't turn it (API 26-27). */
    @Test
    fun aPictureIsTurnedAsItWasTaken() {
        val wide = Bitmap.createBitmap(2, 1, Bitmap.Config.ARGB_8888).apply {
            setPixel(0, 0, Color.RED)
            setPixel(1, 0, Color.BLUE)
        }
        val turned = AvatarPicture.oriented(wide, android.media.ExifInterface.ORIENTATION_ROTATE_90)
        assertEquals(1, turned.width)
        assertEquals(2, turned.height)
        assertEquals(Color.RED, turned.getPixel(0, 0))
        assertEquals(Color.BLUE, turned.getPixel(0, 1))
        assertTrue(AvatarPicture.oriented(wide, android.media.ExifInterface.ORIENTATION_NORMAL) === wide)
    }
}
