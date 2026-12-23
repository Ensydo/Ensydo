package com.ensydo.nativeapp.screens.history

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's Activity (screens/activity.rs) as the app reads it, and the key the app writes for it. */
@RunWith(RobolectricTestRunner::class)
class ActivityModelTest {
    private val json = """
        {"screen":"activity","any":true,
         "people":[{"id":"u1","name":"Chris","you":true,"avatar":{"picture":null,"color":"amber","letters":"C"},"chosen":false},
                   {"id":"bob","name":"","you":false,"avatar":{"picture":null,"color":"teal","letters":""},"chosen":true}],
         "lists":[{"id":"inbox","is":"inbox","name":"","depth":0,"mark":{"icon":{"kind":"lucide","name":"inbox"},"color":null,"inbox":true},"chosen":false},
                  {"id":"area:default-area","is":"personal","name":"","depth":0,"chosen":true},
                  {"id":"l1","is":"list","name":"Garden › Beds","depth":1,"mark":{"icon":{"kind":"lucide","name":"list"},"color":"teal","inbox":false},"chosen":false}],
         "kinds":[{"kind":"created","chosen":false},{"kind":"comment","chosen":true}],
         "filtering":true,"cards":[],"more":true,"empty":"filtered"}
    """.trimIndent()

    // @feature:history.activity
    @Test
    fun readsTheFiltersAndTheirChoices() {
        val m = ActivityModel.parse(JSONObject(json))
        assertTrue(m.any && m.filtering && m.more)
        assertEquals("filtered", m.empty)
        assertEquals(listOf("u1", "bob"), m.people.map { it.person.id })
        assertTrue(m.people[0].person.you)
        assertTrue(m.people[1].chosen)
        assertEquals(listOf(ListIs.Inbox, ListIs.Personal, ListIs.List), m.lists.map { it.`is` })
        assertNull(m.lists[1].mark)
        assertTrue(m.lists[1].chosen)
        assertEquals("Garden › Beds", m.lists[2].name)
        assertEquals(1, m.lists[2].depth)
        assertEquals("teal", m.lists[2].mark?.color)
        assertTrue(m.lists[0].mark?.inbox == true)
        assertEquals(listOf(ActivityKind.Created, ActivityKind.Comment), m.kinds.map { it.kind })
        assertFalse(m.kinds[0].chosen)
    }

    // @feature:tasks.activity
    @Test
    fun readsATasksTotalAndNoneElsewhere() {
        assertNull(ActivityModel.parse(JSONObject(json)).total)
        assertEquals(75, ActivityModel.parse(JSONObject(json).put("total", 75)).total)
    }

    // @feature:history.activity
    @Test
    fun theKeyCarriesOnlyTheFiltersChosen() {
        assertEquals(JSONObject("""{"screen":"activity"}""").toString(), activityKey(ActivityFilters(), 0))
        val key = JSONObject(activityKey(ActivityFilters(setOf("bob"), setOf("area:a1"), setOf(ActivityKind.Comment), "milk"), 120))
        assertEquals("bob", key.getJSONArray("people").getString(0))
        assertEquals("area:a1", key.getJSONArray("lists").getString(0))
        assertEquals("comment", key.getJSONArray("kinds").getString(0))
        assertEquals("milk", key.getString("query"))
        assertEquals(120, key.getInt("limit"))
    }
}
