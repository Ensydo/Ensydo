package com.ensydo.nativeapp.screens.groups

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › Groups and a group's page at the phone's 412 dp, light and dark, from the core's
 * screen (groups-settings.json, written by the core's test), against app/screenshots: the list,
 * the user's Family (Bob, Carol invited, Dora by email, an area and a list shared with it) and
 * Bob's Book club, which the user may only leave.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GroupsScreenshotTest {
    private val model = GroupsModel.parse(JSONObject(javaClass.getResource("/groups-settings.json")!!.readText()))

    private val none = object : GroupsActions {
        override fun create(name: String) = Unit
        override fun rename(group: String, name: String) = Unit
        override fun invite(group: String, email: String) = Unit
        override fun answer(group: String, yes: Boolean) = Unit
        override fun withdrawPending(group: String, pending: String) = Unit
        override fun remove(group: String, user: String) = Unit
        override fun makeOwner(group: String, user: String) = Unit
        override fun end(group: String) = Unit
        override fun openLeave(group: String) = Unit
        override fun closeLeave() = Unit
        override fun leave(group: String, handOver: List<String>) = Unit
    }

    private fun capture(name: String, content: @androidx.compose.runtime.Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() }
        }
    }

    private fun list(name: String) = capture(name) { GroupsContent(ScreenState.Ready(model), GroupsUi(), none, Chrome(), {}, {}) }

    private fun page(name: String, i: Int) = capture(name) { GroupContent(ScreenState.Ready(model), model.groups[i].id, GroupsUi(), none, Chrome(), null) {} }

    // @feature:groups.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun listLight() = list("groups-light")

    // @feature:groups.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun listDark() = list("groups-dark")

    // @feature:groups.manage
    @Test
    @Config(qualifiers = "w412dp-h1400dp-xxhdpi")
    fun ownersPageLight() = page("group-owner-light", 0)

    // @feature:groups.manage
    @Test
    @Config(qualifiers = "w412dp-h1400dp-night-xxhdpi")
    fun ownersPageDark() = page("group-owner-dark", 0)

    // @feature:groups.manage
    /** German at a large text size: nothing cut. */
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun membersPageGermanLarge() = page("group-member-de-large", 1)
}
