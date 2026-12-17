package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.BarHeading
import com.ensydo.nativeapp.screens.bar.BarModel
import com.ensydo.nativeapp.screens.bar.BarRow
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.lucide.Sprout
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A bar place's picker (MobileNavMenu's `slot` card): the views, the tools, an area's lists; Today lit. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlacePickerScreenshotTest {
    private val model = BarModel(
        places = BarModel.START.places,
        choices = listOf(
            BarRow(BarChoice("inbox", ChoiceKind.Inbox), null, "views", 0),
            BarRow(BarChoice("today", ChoiceKind.View), null, "views", 0),
            BarRow(BarChoice("upcoming", ChoiceKind.View), null, "views", 0),
            BarRow(BarChoice("anytime", ChoiceKind.View), null, "views", 0),
            BarRow(BarChoice("someday", ChoiceKind.View), null, "views", 0),
            BarRow(BarChoice("search", ChoiceKind.Search), null, "tools", 0),
            BarRow(BarChoice("habits", ChoiceKind.Tool), null, "tools", 0),
            BarRow(BarChoice("calendar", ChoiceKind.Tool), null, "tools", 0),
            BarRow(BarChoice("home", ChoiceKind.Area, "Home"), null, "lists", 0),
            BarRow(BarChoice("garden", ChoiceKind.List, "Garden", ListGlyph.Lucide(LucidePaths.Sprout), "green"), null, "lists", 1),
            BarRow(BarChoice("chores", ChoiceKind.List, "Chores", ListGlyph.Emoji("🧹"), null), null, "lists", 1),
            BarRow(null, BarHeading(null, true), "lists", 0),
            BarRow(BarChoice("trip", ChoiceKind.List, "Trip", null, "blue"), null, "lists", 1),
        ),
    )

    // @feature:views.phone-bar
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = captureRoboImage("screenshots/place-picker-light.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.width(412.dp).background(c.background).padding(12.dp)) {
                Box(Modifier.fillMaxWidth().background(c.popover, RoundedCornerShape(26.dp)).padding(6.dp)) {
                    PlacePicker(model, remember { Chrome() }, now = model.places[1]) {}
                }
            }
        }
    }
}
