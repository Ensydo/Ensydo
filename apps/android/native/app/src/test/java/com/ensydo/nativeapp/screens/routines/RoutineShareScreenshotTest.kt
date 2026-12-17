package com.ensydo.nativeapp.screens.routines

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
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A routine's Share sheet at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots: its tabs on With people, the core's own sheet with two people and an address
 * ticked (src/test/resources/routine-share.json), and on In a list, the core's Move sheet of a
 * shared routine (routine-move.json).
 */
// @feature:habits.share @feature:share.routines
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RoutineShareScreenshotTest {
    private val sample = JSONObject(javaClass.getResource("/routine-share.json")!!.readText())
    private val moves = JSONObject(javaClass.getResource("/routine-move.json")!!.readText())

    private fun capture(name: String, way: ShareWay = ShareWay.People) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                val r = EnsydoTokens.radius.sheet
                Column(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(topStart = r, topEnd = r)).padding(top = 20.dp)) {
                    val m = RoutineShareModel.parse(sample.getJSONArray("sheets").getJSONObject(1))
                    RoutineShareTabs(m.name, way, {}, people = { RoutineShare(m, m.picks, true, {}, {}, {}) }) {
                        RoutineMove(RoutineMoveModel.parse(moves.getJSONArray("sheets").getJSONObject(2)), {}, title = false) {}
                    }
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("routine-share-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("routine-share-dark")

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun listLight() = capture("routine-share-list-light", ShareWay.List)

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun listDark() = capture("routine-share-list-dark", ShareWay.List)
}
