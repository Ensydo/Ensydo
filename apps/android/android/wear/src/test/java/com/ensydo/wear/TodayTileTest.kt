package com.ensydo.wear

import androidx.wear.protolayout.LayoutElementBuilders
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class TodayTileTest : WearTest() {

    /** Every text in a layout, depth first */
    private fun texts(e: LayoutElementBuilders.LayoutElement): List<String> = when (e) {
        is LayoutElementBuilders.Text -> listOf(e.text?.value ?: "")
        is LayoutElementBuilders.Box -> e.contents.flatMap { texts(it) }
        is LayoutElementBuilders.Column -> e.contents.flatMap { texts(it) }
        else -> emptyList()
    }

    @Test
    fun theTileCountsTodayWithoutWhatWasTicked() {
        Repo.onView(c, view(today = listOf(task("a", "A"), task("b", "B"), task("c", "C"))))
        Repo.tick(c, Repo.state.value.today.first())
        val t = texts(TodayTile.layout(c, Repo.state.value))
        assertTrue(t.toString(), t.containsAll(listOf("Today", "2", "tasks", "+ Add")))
    }

    @Test
    fun withoutThePhoneTheTileSaysSo() {
        val t = texts(TodayTile.layout(c, Repo.state.value))
        assertTrue(t.toString(), "Open Ensydo on your phone" in t)
    }
}
