package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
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

/**
 * A list's Share sheet with its people at the phone's 412 dp, light and dark: the owner's view
 * (the user, a member whose key changed, an agent, someone invited to look, an address waiting, and what whoever is added next may do),
 * and a person's details with their security code.
 */
// @feature:share.members @feature:share.withdraw @feature:share.security-code @feature:share.look-only
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharePeopleScreenshotTest {
    private val people = SharePeopleState(people = SharePeople.parse(SharePeopleFixtures.owner()))

    private fun capture(name: String, details: Boolean) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                SheetSurface {
                    if (details) {
                        PersonDetails(people.people.people[1], onBack = {})
                    } else {
                        ListShareHead("Groceries")
                        SheetGroups {
                            ListInviteContent(ListInviteState(people = ListPeople.parse(SharePeopleFixtures.owner())), null, onAdd = {}, onType = {}, onAnswer = {}, showSent = false)
                            SharePeopleContent(people, onDetails = {}, onAsk = {}, onRemove = {}, onWithdraw = {})
                        }
                    }
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("share-people-light", details = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("share-people-dark", details = false)

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun detailsLight() = capture("share-person-light", details = true)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun detailsDark() = capture("share-person-dark", details = true)
}
