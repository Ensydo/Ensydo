package com.ensydo.nativeapp.screens.routines

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RoutinesModelTest {
    private fun days(n: Int) = (0 until n).joinToString(",", "[", "]") { i -> """{"date":"2026-12-${"%02d".format(3 + i)}","state":"done"}""" }

    private fun card(id: String, kind: String = "build", often: String = """{"say":"daily"}""") =
        """{"id":"$id","name":"R $id","icon":null,"color":"green","kind":"$kind","listId":null,"watching":false,"takesPart":true,""" +
            """"done":false,"fraction":0,"progress":{"type":"amount","amount":5,"need":20,"unit":"pages"},""" +
            """"stats":{"streak":3,"best":5,"unit":"day","total":12,"onTime":null,"rate":0.25},"dueIn":null,"last":null,"turn":null,""" +
            """"checkedBy":[],"label":null,"week":${days(7)},"recent":${days(14)},"often":$often}"""

    /** As the core writes it (screens/routines_page.rs). */
    @Test
    fun readsTheGroupsInTheCoresOrder() {
        val json = JSONObject(
            """{"screen":"routines","by":"category","headed":false,"allHidden":false,"any":true,"hiddenCount":0,""" +
                """"places":[],"categories":[],"kinds":[],"archived":[{"id":"o","name":"Old","icon":null,"color":null}],""" +
                """"groups":[{"key":"","kind":{"type":"none"},"routines":[${card("a")}]},""" +
                """{"key":"c1","kind":{"type":"category","id":"c1","name":"Health","icon":null,"color":"red"},""" +
                """"routines":[${card("b", "build", """{"say":"onDays","count":2,"days":[1,3,5]}""")},""" +
                """${card("c", "chore", """{"say":"every","n":3,"unit":"day","afterDone":false,"onSchedule":true}""")},""" +
                """${card("d", "avoid", """{"say":"atMostAmount","amount":30,"unit":"min","per":"day"}""")}]}],""" +
                """"days":[${(3..16).joinToString(",") { """{"date":"2026-12-%02d","weekday":${(it + 1) % 7},"day":$it,"today":${it == 16}}""".format(it) }}]}""",
        )
        val m = RoutinesModel.parse(json)
        assertEquals(listOf("", "c1"), m.groups.map { it.key })
        assertEquals(GroupHead.None, m.groups[0].head)
        assertEquals(GroupHead.Category("Health", "red"), m.groups[1].head)
        val a = m.groups[0].routines.single()
        assertEquals(14, a.recent.size)
        assertEquals(Progress(5.0, 20.0, "pages"), a.progress)
        assertEquals(3.0, a.streak)
        assertEquals(OftenSays.Daily, a.often)
        assertEquals(
            listOf(
                OftenSays.OnDays(2, listOf(1, 3, 5)),
                OftenSays.Every(3, "day", afterDone = false, onSchedule = true),
                OftenSays.AtMostAmount(30.0, "min", "day"),
            ),
            m.groups[1].routines.map { it.often },
        )
        assertEquals("Old", m.archived.single().name)
        // The header's days as the core gives them: 2026-12-16 is a Wednesday, today, last.
        assertEquals(14, m.days.size)
        assertEquals(DayHead("2026-12-16", 3, 16, true), m.days.last())
        assertTrue(m.days.dropLast(1).none { it.today })
    }

    @Test
    fun readsTheDetails() {
        val json = JSONObject(
            """{"screen":"routine","card":${card("a")},"description":"Before bed","category":null,"archived":false,""" +
                """"period":null,"month":{"done":5,"due":15,"slips":0},"todayAmount":5,"todayNeed":20,"skipped":false,""" +
                """"canSkip":true,"year":${days(14)},"daysDone":9,"per":"week"}""",
        )
        val d = RoutineDetailsModel.parse(json)
        assertEquals("a", d.routine.id)
        assertEquals("Before bed", d.description)
        assertEquals(5, d.monthDone)
        assertEquals(15, d.monthDue)
        assertEquals(20.0, d.todayNeed, 0.0)
        assertEquals(14, d.year.size)
        assertEquals(9, d.daysDone)
        assertEquals("week", d.per)
    }

    @Test
    fun asManyDaysAsFitBesideTheNames() {
        // routines-days.test.ts: 360 px → 5, 176 + 8·32 → 8, wide → 14; a phone's 396 → 6.
        assertEquals(5, daysThatFit(androidx.compose.ui.unit.Dp(360f)))
        assertEquals(8, daysThatFit(androidx.compose.ui.unit.Dp(176f + 8 * 32f)))
        assertEquals(14, daysThatFit(androidx.compose.ui.unit.Dp(2000f)))
        assertEquals(6, daysThatFit(androidx.compose.ui.unit.Dp(396f)))
    }
}
