package com.ensydo.nativeapp.screens.arrange

import com.ensydo.nativeapp.core.BrowseArea
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.BrowsePlace
import com.ensydo.nativeapp.core.Movable
import com.ensydo.nativeapp.core.Reach
import com.ensydo.nativeapp.core.ShareAsk
import com.ensydo.nativeapp.ui.arrangeMove
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Arrange's drag rules (the web's lib/area-drag and ArrangeSheet), on rows laid out 50 px apart. */
class ArrangeDragTest {
    private fun place(id: String, reach: Reach = Reach.Own) = BrowsePlace(id, id, 0, 0, reach = reach)

    private val home = BrowseArea("home", "Home", false, listOf(place("garden"), place("chores")), mine = true, movable = Movable(0, last = false))
    private val work = BrowseArea("work", "Work", false, listOf(place("plans"), place("club", Reach.Stays)), mine = true, movable = Movable(1, last = true))
    private val shared = BrowseArea(null, null, true, listOf(place("loose", Reach.Others)))
    private val groups = listOf(home, work, shared)

    /** Each row 50 px tall, headings and lists in the order shown. */
    private fun spans(drag: ArrangeDrag): Map<String, Span> {
        var y = 0f
        val out = mutableMapOf<String, Span>()
        for ((g, lists) in drag.shown(groups)) {
            out["h:${g.key}"] = Span(y, y + 50f).also { y += 50f }
            for (l in lists) out["l:${l.id}"] = Span(y, y + 50f).also { y += 50f }
        }
        return out
    }

    private fun ArrangeDrag.to(y: Float) = move(y, groups, spans(this))

    // @feature:views.phone-arrange
    @Test
    fun aListMovesAmongItsAreasLists() {
        val d = ArrangeDrag()
        d.startList("chores", groups)
        d.to(60f) // over Garden's top half
        assertEquals(listOf("chores", "garden"), d.shown(groups)[0].second.map { it.id })
        assertEquals(ArrangeMove.List("chores", "home", 0), d.end(groups))
    }

    // @feature:views.phone-arrange
    @Test
    fun onAnotherAreasHeadingItGoesToItsEnd() {
        val d = ArrangeDrag()
        d.startList("garden", groups)
        d.to(170f) // Work's heading (Home: 0–150 with its two lists, so Work's at 150–200 once Garden left)
        assertEquals(ArrangeMove.List("garden", "work", 2), d.end(groups))
    }

    // @feature:views.phone-arrange
    @Test
    fun someoneElsesListSharedThroughItsAreaStaysAndOwnListsStayOutOfSharedWithYou() {
        val d = ArrangeDrag()
        d.startList("club", groups)
        d.to(10f) // Home's heading
        assertNull(d.end(groups))
        d.startList("garden", groups)
        d.to(330f) // Shared with you's heading
        assertNull(d.end(groups))
        d.startList("loose", groups)
        d.to(10f)
        assertEquals(ArrangeMove.List("loose", "home", 2), d.end(groups))
    }

    // A drop that changes who sees the list (the core's `asks`) is taken: the move asks first.
    // @feature:views.phone-arrange
    // @feature:areas.share-confirm
    @Test
    fun aDropIntoASharedAreaIsTakenAndAsksFirst() {
        val asking = listOf(home.copy(lists = listOf(BrowsePlace("garden", "garden", 0, 0, asks = mapOf("work" to ShareAsk.Share)), place("chores"))), work, shared)
        val d = ArrangeDrag()
        d.startList("garden", asking)
        d.move(170f, asking, spans(d))
        assertEquals(ArrangeMove.List("garden", "work", 2), d.end(asking))
        val browse = BrowseModel(null, asking, true)
        assertEquals(ShareAsk.Share, arrangeMove(browse, "garden", "work", 2)?.ask)
        assertEquals("Work", arrangeMove(browse, "garden", "work", 2)?.areaName)
        // Among its own area's lists it asks nothing.
        assertNull(arrangeMove(browse, "garden", "home", 1)?.ask)
    }

    // The user's own list shared through its shared area: a drop elsewhere asks what the core says, whether it stays shared.
    // @feature:areas.share-confirm
    @Test
    fun aListLeavingTheSharedAreaThatSharesItAsksFirst() {
        val club = BrowseArea("club", "Club", false, listOf(BrowsePlace("chess", "Chess", 0, 0, asks = mapOf("home" to ShareAsk.Unshare("Club")))), mine = true)
        val browse = BrowseModel(null, listOf(home, club), true)
        assertEquals(ShareAsk.Unshare("Club"), arrangeMove(browse, "chess", "home", 0)?.ask)
        assertNull(arrangeMove(browse, "chess", "club", 0)?.ask)
    }

    // @feature:views.phone-arrange
    @Test
    fun anAreaMovesAmongTheUsersOwnAndLetGoInPlaceSendsNothing() {
        val d = ArrangeDrag()
        d.startArea("home", groups)
        d.to(10f)
        assertNull(d.end(groups))
        d.startArea("home", groups)
        d.to(290f) // below Work's middle
        assertEquals(listOf("work", "home", "shared"), d.shown(groups).map { it.first.key })
        assertEquals(ArrangeMove.Area("home", 1), d.end(groups))
        // The new order stays until Browse's model shows it, or the core didn't take it.
        d.settle(groups)
        assertEquals("work", d.shown(groups)[0].first.key)
        d.settle(listOf(work.copy(movable = Movable(0, last = false)), home.copy(movable = Movable(1, last = true)), shared))
        assertEquals("home", d.shown(groups)[0].first.key)
        d.startArea("home", groups)
        d.to(290f)
        d.end(groups)
        d.settle(groups, force = true)
        assertEquals("home", d.shown(groups)[0].first.key)
    }
}
