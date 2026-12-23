package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.screens.updates.Detail
import com.ensydo.nativeapp.screens.updates.FeedList
import com.ensydo.nativeapp.screens.updates.Notice
import com.ensydo.nativeapp.screens.updates.NoticeSummary
import com.ensydo.nativeapp.screens.updates.OthersCard
import com.ensydo.nativeapp.screens.updates.OwnCard
import com.ensydo.nativeapp.screens.updates.OwnChange
import com.ensydo.nativeapp.screens.updates.OwnLine
import com.ensydo.nativeapp.screens.updates.Said
import com.ensydo.nativeapp.ui.account.DeviceName

/** The activity card's tests' news: Ana's comment, her two completed tasks, and the own card. */
internal object ActivityFixtures {
    val ana = CardAssignee(id = "ana", name = "Ana", you = false, color = "teal", letters = "A")

    /** Their list, "Trip" in teal. */
    val trip = FeedList("l1", "Trip", HitMark(lucideGlyph("plane"), "teal", inbox = false), trashed = false)

    fun notice(key: String, kind: String, subject: String, line: String? = null) = Notice(
        key = key, kind = kind, cancelled = false, listId = "l1", list = trip, taskId = "t-$key", by = ana, subject = subject,
        line = line, at = 0L, live = true, told = null, link = "",
    )

    val comment = OthersCard(1, listOf(notice("c1", "comment", "Plan the trip", "Booked the train, see you there")), null)

    val completed = listOf(notice("a", "completed", "Shop"), notice("b", "completed", "Cook dinner"))
    val summed = OthersCard(2, completed, NoticeSummary(same = true, count = 2, by = ana, listId = "l1", list = trip, taskIds = listOf("t-a", "t-b")))

    val own = OwnCard(
        round = 1,
        device = DeviceName.Browser("Chrome", "Windows"),
        icon = "computer",
        count = 2,
        lines = listOf(
            OwnLine("t1", "Buy stamps", listOf(OwnChange(Said("completed"), null, false))),
            OwnLine("t2", "Call Bo", listOf(OwnChange(Said("setPriority"), Detail.Priorities(0, 3), false), OwnChange(Said("renamed"), Detail.Names("Call", "Call Bo"), false))),
        ),
        listId = "l1",
        taskId = "t1",
        others = listOf("t2"),
    )
}
