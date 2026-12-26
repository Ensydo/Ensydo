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
                """{"key":"c1","kind":{"type":"category","id":"c1","name":"Health","icon":null,"color":"red","up":false,"down":true},""" +
                """"routines":[${card("b", "build", """{"say":"onDays","count":2,"days":[1,3,5]}""")},""" +
                """${card("c", "chore", """{"say":"every","n":3,"unit":"day","afterDone":false,"onSchedule":true}""")},""" +
                """${card("d", "avoid", """{"say":"atMostAmount","amount":30,"unit":"min","per":"day"}""")}]}],""" +
                """"days":[${(3..16).joinToString(",") { """{"date":"2026-12-%02d","weekday":${(it + 1) % 7},"day":$it,"today":${it == 16}}""".format(it) }}]}""",
        )
        val m = RoutinesModel.parse(json)
        assertEquals(listOf("", "c1"), m.groups.map { it.key })
        assertEquals(GroupHead.None, m.groups[0].head)
        assertEquals(GroupHead.Category("Health", "red", "c1", up = false, down = true), m.groups[1].head)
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

    // @feature:habits.chores
    @Test
    fun aChoreSaysWhoseTurnItIsAndWhoDidItLast() {
        val plain = card("a", "chore")
        val none = routine(JSONObject(plain))
        assertEquals(null, none.last)
        assertEquals(false, none.yourTurn)
        val r = routine(
            JSONObject(
                plain.replace(""""last":null,"turn":null""", """"last":{"date":"2026-12-14","member":"u2","you":false,"name":"Sam","days":2},"turn":"u3","turnName":"Kim""""),
            ),
        )
        assertEquals(LastDone("Sam", you = false, days = 2), r.last)
        assertEquals("Kim", r.turnName)
        assertEquals(true, routine(JSONObject(plain.replace(""""turn":null""", """"turn":"me","yourTurn":true"""))).yourTurn)
    }

    /** A month view's page: its view, today, the calendar's head and each card's month. */
    // @feature:habits.page
    @Test
    fun readsAMonthsPage() {
        val json = JSONObject(
            """{"screen":"routines","by":"category","headed":false,"allHidden":false,"any":true,"hiddenCount":0,""" +
                """"places":[],"categories":[],"kinds":[],"archived":[],"view":"month","today":"2026-12-16",""" +
                """"month":{"month":"2026-12","weekdays":[1,2,3,4,5,6,0],"pad":1},""" +
                """"groups":[{"key":"","kind":{"type":"none"},"routines":[${card("a").replace(""""week":${days(7)},"recent":${days(14)},""", """"month":${days(14)},""")}]}],"days":[]}""",
        )
        val m = RoutinesModel.parse(json)
        assertEquals(RoutinesView.Month, m.view)
        assertEquals("2026-12-16", m.today)
        assertEquals(MonthHead(listOf(1, 2, 3, 4, 5, 6, 0), 1), m.month)
        val a = m.groups.single().routines.single()
        assertEquals(14, a.month.size)
        assertTrue(a.week.isEmpty() && a.recent.isEmpty() && a.year.isEmpty())
        assertTrue(a.takesPart)
    }

    /** The cards' grid follows the web's: phones' Month two dense (one past 1.3× the font), else 16 rem (Year 22) at least. */
    // @feature:habits.page
    @Test
    fun cardsSitAsTheWebsGridDoes() {
        val dp = { v: Float -> androidx.compose.ui.unit.Dp(v) }
        assertEquals(CardGrid(2, dense = true), cardGrid(RoutinesView.Month, dp(396f), 1f))
        assertEquals(CardGrid(1, dense = true), cardGrid(RoutinesView.Month, dp(396f), 1.5f))
        // A tablet's month: not dense, as many as fit.
        assertEquals(CardGrid(3, dense = false), cardGrid(RoutinesView.Month, dp(800f), 1f))
        // A 700 dp tablet with Layers beside the page: a narrow page, still the tablet's grid (the web's phone is the viewport's).
        assertEquals(CardGrid(1, dense = false), cardGrid(RoutinesView.Month, dp(428f), 1f, window = dp(700f)))
        assertEquals(CardGrid(1, dense = false), cardGrid(RoutinesView.Week, dp(396f), 1f))
        assertEquals(CardGrid(3, dense = false), cardGrid(RoutinesView.Week, dp(800f), 1f))
        assertEquals(CardGrid(2, dense = false), cardGrid(RoutinesView.Week, dp(800f), 1.5f))
        assertEquals(CardGrid(2, dense = false), cardGrid(RoutinesView.Year, dp(800f), 1f))
        assertEquals(CardGrid(1, dense = false), cardGrid(RoutinesView.Year, dp(396f), 1f))
    }

    /** The view picks the core's key; Table, the default, is the bare key the shell watched before. */
    // @feature:habits.page
    @Test
    fun theViewIsInTheKey() {
        assertEquals("""{"screen":"routines"}""", RoutinesViewModel.key(RoutinesView.Table))
        assertEquals("""{"screen":"routines","look":{"view":"year"}}""", RoutinesViewModel.key(RoutinesView.Year))
        assertEquals(RoutinesView.Compact, RoutinesView.of("compact"))
        assertEquals(RoutinesView.Table, RoutinesView.of("nonsense"))
    }

    @Test
    fun readsTheDetails() {
        val json = JSONObject(
            """{"screen":"routine","card":${card("a")},"description":"Before bed","category":null,"archived":false,""" +
                """"period":null,"month":{"done":5,"due":15,"slips":0},"todayAmount":5,"todayNeed":20,"skipped":false,""" +
                """"canSkip":true,"year":${days(14)},"daysDone":9,"per":"week","descriptionMax":300}""",
        )
        val d = RoutineDetailsModel.parse(json)
        assertEquals("a", d.routine.id)
        assertEquals("Before bed", d.description)
        // The core's limit, not one of the app's own.
        assertEquals(300, d.descriptionMax)
        assertEquals(5, d.monthDone)
        assertEquals(15, d.monthDue)
        assertEquals(20.0, d.todayNeed, 0.0)
        assertEquals(14, d.year.size)
        assertEquals(9, d.daysDone)
        assertEquals("week", d.per)
    }

    @Test
    fun asManyDaysAsFitBesideTheNames() {
        // routines-days.test.ts: 360 px → 5, 176 + 8·32 → 8, wide → 14; a phone's 396 → 6 (Auto, the core's 14 days).
        fun fit(w: Float) = tableDays(RoutinesDays.Auto, 14, androidx.compose.ui.unit.Dp(w)).shown
        assertEquals(5, fit(360f))
        assertEquals(8, fit(176f + 8 * 32f))
        assertEquals(14, fit(2000f))
        assertEquals(6, fit(396f))
    }
}
