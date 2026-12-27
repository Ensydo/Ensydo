package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.EllipsisVertical
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.Settings2
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** One title row for every header (8bD84R6A): the name gets smaller before it's cut, and nothing else does. */
@Config(qualifiers = "w411dp-h914dp-xxhdpi")
class HeadTitleComposeTest : NotesComposeTest() {
    private var title by mutableStateOf("")
    private var largest by mutableStateOf(30)
    private var look by mutableStateOf(SUNK_STAYS)
    private var link by mutableStateOf(false)

    private fun header() = rule.setContent {
        val dev = DevState(on = setOf("list-header-title=$largest"))
        CompositionLocalProvider(LocalDev provides dev) { EnsydoTheme {
            val c = LocalColors.current
            val head = PageHead(title, LucidePaths.List, c.foreground, linkMark = Color.Red.takeIf { link })
            val buttons = listOf(headButton(LucidePaths.Search, "Search", "one") {}, headButton(LucidePaths.Settings2, "View", "two") {}, headButton(LucidePaths.EllipsisVertical, "More", "three") {})
            Column { Box(Modifier.fillMaxWidth().testTag("header")) { SunkHeader(look, head, rememberSunkTones(head), buttons) } }
        } }
    }

    /** [sp]: its letters' size, from its line, which is 1.2 of them. */
    private class Shown(val sp: Float, val cut: Boolean, val left: Dp, val height: Dp, val buttons: List<Pair<Dp, Dp>>)

    private fun shown(name: String): Shown {
        title = name
        rule.waitForIdle()
        val layouts = mutableListOf<TextLayoutResult>()
        val node = rule.onNodeWithTag("list-title")
        rule.runOnIdle { node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts) }
        val l = layouts.single()
        assertEquals(1, l.lineCount)
        return Shown(
            l.size.height / rule.density.density / 1.2f, l.isLineEllipsized(0), node.getBoundsInRoot().left, rule.onNodeWithTag("header").getBoundsInRoot().height,
            listOf("one", "two", "three").map { t -> rule.onNodeWithTag(t).getBoundsInRoot().let { it.width to it.height } },
        )
    }

    private val names = listOf("Work", "Website relaunch", "Moving to the new flat", "Everything that is left to do before we move to the new flat")

    /** The icon (the name starts after it), the buttons and the header's height, whatever the name is. */
    private fun assertOnlyTheNameChanges(): kotlin.collections.List<Shown> {
        val all = names.map(::shown)
        for (s in all) {
            assertEquals(56f, s.left.value, 0.5f)
            for ((w, h) in s.buttons) {
                assertEquals(44f, w.value, 0.5f)
                assertEquals(44f, h.value, 0.5f)
            }
            assertEquals(all[0].height.value, s.height.value, 0.01f)
        }
        return all
    }

    @Test
    fun a_long_name_gets_smaller_before_it_is_cut() {
        header()
        val (short, longer, long, endless) = assertOnlyTheNameChanges()
        assertEquals(30f, short.sp, NEAR)
        assertTrue("${longer.sp}", longer.sp > long.sp && longer.sp < 30f && !longer.cut)
        assertTrue("${long.sp}", long.sp >= 18f && !long.cut)
        assertEquals(18f, endless.sp, NEAR)
        assertTrue(endless.cut)
    }

    /** At the largest and the smallest setting, and in the header that scrolls away. */
    @Test
    fun icon_and_buttons_keep_their_size_at_every_setting() {
        header()
        for (at in listOf(18, 40)) {
            largest = at
            for (one in listOf(SUNK_STAYS, SUNK_AWAY)) {
                look = one
                assertEquals(at.toFloat(), assertOnlyTheNameChanges()[0].sp, NEAR)
            }
        }
    }

    @Test
    @Config(fontScale = 2f)
    fun with_large_text_a_name_is_no_smaller_either() {
        header()
        val all = assertOnlyTheNameChanges()
        assertTrue(all.last().cut)
        largest = 18
        assertEquals(shown("Work").sp, all.last().sp, 0f)
        assertTrue(all[0].sp > all.last().sp)
    }

    // @feature:share.view-link
    @Test
    fun the_link_mark_stays_beside_a_long_name() {
        link = true
        header()
        shown(names.last())
        val name = rule.onNodeWithTag("list-title").getBoundsInRoot()
        val mark = rule.onNodeWithTag("list-link-mark").getBoundsInRoot()
        assertEquals(6f, (mark.left - name.right).value, 0.5f)
        assertEquals(20f, mark.width.value, 0.5f)
        assertTrue(mark.right <= rule.onNodeWithTag("one").getBoundsInRoot().left)
    }

    /** In the island: the icon at 20 dp, the name at 20 sp whatever it was in the header, and never into the buttons. */
    @Test
    fun in_the_island_every_name_is_as_large() = assertIsland()

    @Test
    @Config(fontScale = 2f)
    fun with_large_text_too() = assertIsland()

    private fun assertIsland() {
        var at by mutableStateOf(0f)
        val island = IntoIsland(18.dp) { at }
        var measured by mutableStateOf("")
        rule.setContent { EnsydoTheme {
            BasicText(measured, Modifier.requiredWidth(2000.dp).wrapContentWidth().testTag("measured"), HeadSize(20).style, maxLines = 1)
            Box(Modifier.width(ROOM)) { HeadTitle(PageHead(title, LucidePaths.List, Color.Black), HeadSize(largest).style, Color.Black, Modifier.testTag("row"), Modifier.testTag("name"), island) }
        } }
        fun box(tag: String) = rule.onNodeWithTag(tag).getBoundsInRoot()
        for (name in names) for (max in listOf(18, 30, 40)) {
            title = name
            largest = max
            at = 0f
            rule.waitForIdle()
            val room = ROOM - 18.dp
            val full = box("name")
            assertEquals(40f, full.left.value, 0.5f)
            at = 1f
            rule.waitForIdle()
            val small = box("name")
            // As wide as 20 sp letters are, or as the buttons leave.
            measured = name
            rule.waitForIdle()
            val wanted = minOf(box("measured").width, room - 26.7.dp)
            assertEquals(26.7f, small.left.value, 0.5f)
            assertTrue("$name at $max: ${small.right}", small.right <= room + 0.5.dp)
            assertEquals("$name at $max", wanted.value, small.width.value, 0.03f * wanted.value + 1f)
        }
    }
}

/** A line's height is whole pixels. */
private const val NEAR = 0.4f

/** What three buttons leave the title of the header. */
private val ROOM = 239.dp
