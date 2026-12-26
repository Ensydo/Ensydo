package com.ensydo.nativeapp.screens.view

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.list.ChipTaps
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

/** The core's Notes: Pinned, This week and Earlier; a long German title, notes with and without first lines. */
private val sampleNotes = notesModel(
    JSONObject(
        """{"screen":"notes","options":{"group":"changed","sort":"changed","dir":"asc","doneMode":"off","groupings":["changed","list","tag","none"],"sortings":["changed","title","priority"]},"groups":[
        {"key":{"kind":"pinned"},"listName":null,"rows":[{"id":"n1","title":"Packing list for the mountains","done":false,"listId":"trip","kind":"note","preview":["Boots, map, head torch","Ask Mara about the second rope"]}]},
        {"key":{"kind":"week"},"listName":null,"rows":[{"id":"n2","title":"Kostenvoranschläge für die Badezimmerfliesen und die neue Küchenarbeitsplatte im Vergleich","done":false,"listId":"home","kind":"note","preview":["Fliesen Berger 2.400 €"]},{"id":"n3","title":"Garden","done":false,"listId":"home","kind":"note","preview":[]}]},
        {"key":{"kind":"earlier"},"listName":null,"rows":[{"id":"n4","title":"Books to read","done":false,"listId":"inbox","kind":"note","preview":["The one Jo talked about, with the lighthouse on its cover, and whatever comes after it in the series"]}]}]}""",
    ),
)

/**
 * A tag's view (and Anytime's and Someday's heads) at the phone's 412 dp, light and dark, against the recorded images in
 * app/screenshots (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on purpose).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ViewPageScreenshotTest {
    private fun capture(name: String, kind: Route.ViewKind? = null) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ViewPageContent(
                    ScreenState.Ready(if (kind == null) sampleTagView else sampleTagView.copy(kind = kind.key)),
                    if (kind == null) tagHead("work") else viewHead(kind),
                    if (kind == null) tagEmpty() else viewEmpty(kind),
                    kind?.let { Route.View(it).tag } ?: "route-tag",
                    remember { Chrome() },
                    rememberLazyListState(),
                    {},
                    { _, _ -> },
                    // Anytime's and Someday's View button and Completed chip (4jaNp1Lu); a tag's view has neither.
                    onView = kind?.let { {} },
                    chips = kind?.let { ChipTaps() },
                )
            }
        }
    }

    // @feature:tags.view
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("tag-view-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("tag-view-dark")

    // Anytime's head: its icon and colour, and the line under the title that says what it is.
    // @feature:views.anytime
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun anytime() = capture("anytime-view-light", Route.ViewKind.Anytime)

    // @feature:views.someday
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun someday() = capture("someday-view-dark", Route.ViewKind.Someday)

    // Assigned to me's head: the web's UserRoundCheck in violet, and what it is.
    // @feature:views.assigned-to-me
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun assigned() = capture("assigned-view-light", Route.ViewKind.Assigned)

    private fun notes(name: String) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                ViewPageContent(
                    ScreenState.Ready(sampleNotes), notesHead(), "", "route-notes", remember { Chrome() }, rememberLazyListState(), {}, { _, _ -> }, onView = {},
                )
            }
        }
    }

    // Notes: each with its first lines under the title.
    // @feature:notes.view
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun notesLight() = notes("notes-view-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun notesDark() = notes("notes-view-dark")
}
