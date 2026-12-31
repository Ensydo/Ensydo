package com.ensydo.nativeapp.screens.list

import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.notes.LinkedTask
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.screens.TitleLink
import com.ensydo.nativeapp.screens.routines.sampleListRoutines
import com.ensydo.nativeapp.ui.SheetSurface
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A list at the phone's 412 dp, light and dark, against the recorded images in app/screenshots
 * (`./gradlew :app:recordRoborazziPlayRelease` records them anew after a change on purpose): sections
 * (one empty, one folded), the filter bar with the Completed chip, the View options card (the
 * web's phone card) and rows with their descriptions.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ListScreenshotTest {
    private fun capture(name: String, model: ListModel = sampleList, folded: Set<String> = setOf("s2"), card: Boolean = false, more: Boolean = false, typed: String? = null) =
        captureRoboImage("screenshots/$name.png") {
            EnsydoTheme {
                val ui = remember { Chrome().also { if (card) it.headerMenu = HeaderMenu.View } }
                // What the look holds opens the field with it.
                val filter = typed?.let { rememberPageFilter(ui, it, {}) }
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                    ListContent(
                        ScreenState.Ready(model),
                        folded,
                        ui,
                        PageHead("Work", LucidePaths.List, LocalColors.current.foreground),
                        "route-list",
                        rememberLazyListState(),
                        {}, { _, _ -> }, {}, {}, {}, {}, {},
                        sections = SectionActions({ _, _ -> }, { _, _ -> }, {}),
                        viewMoreOpen = more,
                        pageFilter = filter,
                    )
                }
            }
        }

    // Large German text: the sorting's direction and the defaults' buttons go under their row, uncut.
    // @feature:views.sort-group
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun viewOptionsLarge() = capture(
        "list-view-options-large-german-light",
        sampleList.copy(options = sampleList.options.copy(sort = "changed", dir = "desc", dirApplies = true, sortings = listOf("manual", "changed"), changed = listOf("sort", "group"))),
        card = true,
    )

    // Links in titles: a link to a task is a chip with its title, a Markdown link its text.
    // @feature:tasks.task-links
    @Test
    fun titleLinks() {
        val chip = "https://app.ensydo.com/t/Tr1pPl4n"
        val title = "Book after $chip and read [the guide](https://x.org)"
        val links = listOf(
            TitleLink(11, 11 + chip.length, chip, "Tr1pPl4n", true, LinkedTask("Tr1pPl4n", "t", "Plan the route", false)),
            TitleLink(title.indexOf("[the"), title.length, "the guide"),
        )
        val done = "Pack, see https://app.ensydo.com/t/D0neT4sk"
        val doneLinks = listOf(TitleLink(10, done.length, done.substring(10), "D0neT4sk", true, LinkedTask("D0neT4sk", "d", "Buy the tickets", true)))
        val first = sampleList.parts[0]
        val rows = listOf(
            PartRow(TaskRow("l1", title, false, "work", links = links), 0),
            PartRow(TaskRow("l2", done, false, "work", links = doneLinks), 0),
        )
        capture("list-title-links-light", model = sampleList.copy(parts = listOf(first.copy(rows = rows, open = 2)) + sampleList.parts.drop(1)))
    }

    // A list's routines, a block of rows above its tasks: the check (done, part done, a slip), the
    // progress, who checked in today, and Join for an Each-of-us routine the user isn't in.
    // @feature:habits.in-list
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun routinesLight() = capture("list-routines-light", model = sampleList.copy(routines = sampleListRoutines, today = "2026-12-16"))

    // @feature:habits.in-list
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun routinesDark() = capture("list-routines-dark", model = sampleList.copy(routines = sampleListRoutines, today = "2026-12-16"))

    // A shopping list: its groups with their icons, and what's often bought under them.
    private fun shoppingList(groups: List<Triple<String, String, List<String>>>, often: List<String>, name: String) = sampleList.copy(
        name = name,
        parts = groups.map { (group, title, items) ->
            ListPart("sec:$group", PartHead.Section(group, title, group = group), items.map { PartRow(com.ensydo.nativeapp.TaskRow(it, it, false, "l"), 0) }, items.size)
        },
        shopping = true,
        often = often,
    )

    private val shoppingEnglish = shoppingList(
        listOf(
            Triple("produce", "Fruit and vegetables", listOf("Bananas", "Carrots")),
            Triple("dairy", "Dairy", listOf("Butter", "2 l milk")),
            Triple("meat", "Meat and fish", listOf("500g mince")),
            Triple("other", "Other", listOf("Birthday candles")),
        ),
        listOf("Eggs", "Bread", "Coffee", "Yoghurt"),
        "Groceries",
    )

    // @feature:lists.shopping
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun shoppingLight() = capture("list-shopping-light", model = shoppingEnglish)

    // @feature:lists.shopping
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun shoppingDark() = capture("list-shopping-dark", model = shoppingEnglish)

    // @feature:lists.shopping
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun shoppingLargeGerman() = capture(
        "list-shopping-large-german-light",
        model = shoppingList(
            listOf(
                Triple("produce", "Obst und Gemüse", listOf("Bananen")),
                Triple("dairy", "Milchprodukte", listOf("Butter (Weidemilch)", "2 l Milch")),
                Triple("household", "Haushalt", listOf("Küchenrolle")),
            ),
            listOf("Eier", "Vollkornbrot", "Kaffee", "Spülmaschinentabs"),
            "Einkauf",
        ),
    )

    // A list with a live read-only link: the link mark after its title.
    // @feature:share.view-link
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun linkLight() = capture("list-link-light", model = sampleList.copy(link = true))

    // @feature:share.view-link
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun linkDark() = capture("list-link-dark", model = sampleList.copy(link = true))

    // @feature:sections.manage @feature:views.completed-toggle
    // The filter chips chosen: Types, Assigned to and Tags say what they keep.
    // @feature:tags.filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun filtersLight() = capture("list-filters-light", model = sampleFilteredList)

    // @feature:tags.filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun filtersDark() = capture("list-filters-dark", model = sampleFilteredList)

    // The page filter's field open under the title, what's typed matching one task.
    // @feature:views.page-filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun pageFilterLight() = capture("list-page-filter-light", model = samplePageFiltered, typed = "ven")

    // @feature:views.page-filter
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun pageFilterDark() = capture("list-page-filter-dark", model = samplePageFiltered, typed = "ven")

    /** [sampleList] as the core lays it out for "ven": Book the venue, in its section. */
    private val samplePageFiltered = sampleList.copy(parts = sampleList.parts.filter { it.key == "sec:s1" }.map { p -> p.copy(rows = p.rows.take(1), open = 1) })

    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("list-light")

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("list-dark")

    // @feature:views.completed-toggle
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun doneSection() = capture("list-done-section-light", model = sampleDoneList, folded = emptySet())

    // Completed with won't-do tasks: how many of each, and the chips that show one kind.
    private val wontDoList = sampleDoneList.copy(parts = sampleDoneList.parts.map { if (it.head == PartHead.Completed) it.copy(completed = DoneSplit(2, 1, DoneKind.All)) else it })

    // @feature:tasks.wont-do
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun wontDoKindsLight() = capture("list-wont-do-kinds-light", model = wontDoList, folded = emptySet())

    // @feature:tasks.wont-do
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun wontDoKindsDark() = capture("list-wont-do-kinds-dark", model = wontDoList, folded = emptySet())

    // The View options card over the list, as it opens: the same as the defaults.
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun viewOptions() = capture("list-view-options-light", card = true)

    /** The list sorted by date, latest first, titles on one line, descriptions on: unlike the defaults. */
    private val changedList = sampleList.copy(
        options = sampleList.options.copy(
            sort = "due",
            dir = "desc",
            dirApplies = true,
            lines = 1,
            notes = true,
            view = ViewConfig("section", "due", "desc", lines = 1, notes = true),
            changed = listOf("sort", "titleLines", "description"),
        ),
        parts = sampleList.parts.map { p ->
            p.copy(
                rows = p.rows.map { r ->
                    when (r.task.id) {
                        "n1" -> r.copy(task = r.task.copy(title = "Reply to the landlord about the heating, the window in the bedroom and the rent"), description = "Ask about the boiler · Photos of the window are in the shared album")
                        "a1" -> r.copy(description = "Two rooms, one with a projector")
                        else -> r
                    }
                },
            )
        },
    )

    // More open, with what changed from the defaults (Reset, Use for new lists), and the rows
    // under it as the options say: one title line, the descriptions.
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun viewOptionsChanged() = capture("list-view-options-changed-light", model = changedList, card = true, more = true)

    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun viewOptionsChangedDark() = capture("list-view-options-changed-dark", model = changedList, card = true, more = true)

    // Rows with their descriptions and titles cut after one line, the card closed.
    // @feature:views.options
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun descriptions() = capture("list-descriptions-light", model = changedList)

    /** A section's ⋯ sheet (wACw0oRv), as the routine menu's: the page's scrim, the sheet at the bottom. */
    // @feature:sections.manage
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun sectionMenu() = captureRoboImage("screenshots/list-section-menu-light.png") {
        EnsydoTheme {
            val c = LocalColors.current
            Box(Modifier.fillMaxSize().background(c.background).background(c.sheetScrim), contentAlignment = Alignment.BottomCenter) {
                SheetSurface {
                    SectionMenu("Later", count = 3, first = false, last = false) {}
                }
            }
        }
    }
}
