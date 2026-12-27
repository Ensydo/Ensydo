package com.ensydo.nativeapp.screens.selection

import com.ensydo.nativeapp.core.ScreenHub
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.dates.WhenEdit
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(RobolectricTestRunner::class)
class SelectionViewModelTest {
    /** The core's selection screen for a key: its ids less the [gone] ones, all in list `l`. */
    private class Fake(val gone: Set<String> = emptySet()) : ScreenSource {
        /** False: the core hasn't published the selection yet. */
        @Volatile var published = true

        val shown = CopyOnWriteArrayList<String>()
        val hidden = CopyOnWriteArrayList<String>()
        val sent = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            shown.add(ScreenHub.canonical(JSONObject(key)))
            onChange()
            return AutoCloseable { hidden.add(ScreenHub.canonical(JSONObject(key))) }
        }

        override fun read(key: String): String? {
            if (!published) return null
            val asked = JSONObject(key).getJSONArray("ids")
            val ids = JSONArray()
            for (i in 0 until asked.length()) if (asked.getString(i) !in gone) ids.put(asked.getString(i))
            return JSONObject().put("screen", "selection").put("ids", ids).put("listId", "l").put("open", ids.length()).put("pinned", false).toString()
        }

        override fun send(event: () -> JSONObject) {
            sent.add(event())
        }
    }

    private fun key(vararg ids: String) = ScreenHub.canonical(JSONObject(SelectionModel.key(ids.toList())))

    private fun <T> wait(check: () -> T?): T = runBlocking {
        withTimeout(5_000) {
            var v = check()
            while (v == null) { delay(10); v = check() }
            v
        }
    }

    // @feature:tasks.selection
    @Test
    fun pickingShowsTheCoresSelectionAndANewPickReKeys() {
        val screens = Fake()
        val vm = SelectionViewModel(screens)
        assertNull(vm.state.value)
        vm.toggle("a")
        assertEquals(listOf("a"), wait { vm.state.value?.ids })
        vm.toggle("b")
        assertEquals(listOf("a", "b"), wait { vm.state.value?.ids?.takeIf { it.size == 2 } })
        assertEquals("l", vm.state.value?.listId)
        assertTrue(screens.shown.containsAll(listOf(key("a"), key("a", "b"))))
        // The old key is hidden once the new one is shown.
        wait { if (key("a") in screens.hidden) true else null }
        // Unpicking the last one ends the selection, and hides its key.
        vm.toggle("a")
        vm.toggle("b")
        wait { if (vm.state.value == null) true else null }
        assertFalse(vm.active)
        wait { if (key("a", "b") in screens.hidden) true else null }
    }

    // @feature:tasks.selection
    @Test
    fun aLongPressPicksAndHoldingAPickedOneAgainKeepsIt() {
        val vm = SelectionViewModel(Fake())
        vm.hold("a")
        assertEquals(listOf("a"), wait { vm.state.value?.ids })
        vm.hold("b")
        vm.hold("a")
        assertEquals(listOf("a", "b"), wait { vm.state.value?.ids?.takeIf { it.size == 2 } })
    }

    // @feature:tasks.batch-actions @feature:tasks.selection
    @Test
    fun theBarsActionsSendTheCoresBatchEventsForTheTasksStillThereAndEndTheSelection() {
        val screens = Fake(gone = setOf("x"))
        val vm = SelectionViewModel(screens)
        vm.toggle("a")
        vm.toggle("x")
        vm.toggle("c")
        assertEquals(listOf("a", "c"), wait { vm.state.value?.ids?.takeIf { it.size == 2 } })
        vm.move("l2")
        val move = wait { screens.sent.firstOrNull() }
        assertEquals("batch", move.getString("feature"))
        assertEquals("move", move.getString("event"))
        assertEquals(listOf("a", "c"), move.getJSONArray("ids").let { a -> (0 until a.length()).map(a::getString) })
        assertEquals("l2", move.getString("listId"))
        assertFalse(move.getBoolean("notebook"))
        assertTrue(move.getLong("now") > 0)
        wait { if (vm.state.value == null) true else null }
        assertFalse(vm.active)

        for ((run, event) in listOf<Pair<() -> Unit, String>>(vm::complete to "complete", vm::trash to "trash")) {
            vm.toggle("a")
            wait { vm.state.value }
            run()
            assertEquals(event, wait { screens.sent.lastOrNull()?.getString("event")?.takeIf { it == event } })
            wait { if (vm.state.value == null) true else null }
        }
        // Nothing selected: nothing to send.
        vm.trash()
        assertEquals(3, screens.sent.size)
    }

    // @feature:tasks.batch-actions
    @Test
    fun tagAndAssignSendTheirEventsAndKeepTheSelection() {
        val screens = Fake()
        val vm = SelectionViewModel(screens)
        vm.toggle("a")
        vm.toggle("b")
        wait { vm.state.value?.ids?.takeIf { it.size == 2 } }
        vm.tag("work", add = false)
        val tag = wait { screens.sent.firstOrNull() }
        assertEquals("tag", tag.getString("event"))
        assertEquals("work", tag.getString("tag"))
        assertFalse(tag.getBoolean("add"))
        assertEquals(listOf("a", "b"), tag.getJSONArray("ids").let { a -> (0 until a.length()).map(a::getString) })
        vm.assign("u2")
        val assign = wait { screens.sent.getOrNull(1) }
        assertEquals("assign", assign.getString("event"))
        assertEquals("u2", assign.getString("assignee"))
        vm.assign(null)
        assertTrue(wait { screens.sent.getOrNull(2) }.isNull("assignee"))
        assertEquals(listOf("a", "b"), vm.state.value?.ids)
    }

    // @feature:tasks.batch-actions
    // @feature:tasks.clear-dates
    @Test
    fun pinPriorityAndTurnIntoSendTheirEventsAndKeepTheSelection() {
        val screens = Fake()
        val vm = SelectionViewModel(screens)
        vm.toggle("a")
        vm.toggle("b")
        wait { vm.state.value?.ids?.takeIf { it.size == 2 } }
        vm.pin()
        val pin = wait { screens.sent.firstOrNull() }
        assertEquals("batch", pin.getString("feature"))
        assertEquals("pin", pin.getString("event"))
        assertEquals(listOf("a", "b"), pin.getJSONArray("ids").let { a -> (0 until a.length()).map(a::getString) })
        vm.priority(3)
        val priority = wait { screens.sent.getOrNull(1) }
        assertEquals("priority", priority.getString("event"))
        assertEquals(3, priority.getInt("priority"))
        assertEquals(listOf("a", "b"), priority.getJSONArray("ids").let { a -> (0 until a.length()).map(a::getString) })
        vm.convert(note = true)
        val kind = wait { screens.sent.getOrNull(2) }
        assertEquals("kind", kind.getString("event"))
        assertEquals("note", kind.getString("kind"))
        vm.convert(note = false)
        assertEquals("task", wait { screens.sent.getOrNull(3) }.getString("kind"))
        vm.editWhen(WhenEdit.Start("2026-12-24"))
        val date = wait { screens.sent.getOrNull(4) }
        assertEquals("when", date.getString("event"))
        assertEquals("start", date.getString("edit"))
        assertEquals("2026-12-24", date.getString("date"))
        // No date takes the start off all of them at once.
        vm.editWhen(WhenEdit.NoStart)
        val clear = wait { screens.sent.getOrNull(5) }
        assertEquals("when", clear.getString("event"))
        assertEquals("noStart", clear.getString("edit"))
        assertEquals(listOf("a", "b"), clear.getJSONArray("ids").let { a -> (0 until a.length()).map(a::getString) })
        // Still selected, as on the web: another action can follow.
        assertEquals(listOf("a", "b"), vm.state.value?.ids)
        assertTrue(vm.active)
    }

    @Test
    fun whenEveryPickedTaskIsGoneNothingIsSelectedAndTheNextPickStartsAnew() {
        val screens = Fake(gone = setOf("a"))
        val vm = SelectionViewModel(screens)
        vm.toggle("a")
        wait { if (key("a") in screens.hidden) true else null }
        assertNull(vm.state.value)
        assertFalse(vm.active)
        // The gone one was let go: the next pick is a selection of its own.
        vm.toggle("b")
        assertEquals(listOf("b"), wait { vm.state.value?.ids })
        assertTrue(key("b") in screens.shown)
    }

    @Test
    fun aPickTheCoreHasNotShownYetIsNotActiveSoATapStillOpens() {
        val screens = Fake().apply { published = false }
        val vm = SelectionViewModel(screens)
        vm.toggle("a")
        wait { if (key("a") in screens.shown) true else null }
        assertFalse(vm.active)
        assertNull(vm.state.value)
    }

    @Test
    fun anotherScreenEndsTheSelectionTheSameOneAgainKeepsIt() {
        val vm = SelectionViewModel(Fake())
        vm.onScreen("list:l")
        vm.toggle("a")
        wait { vm.state.value }
        // The activity re-created (a rotation): the same screen comes again.
        vm.onScreen("list:l")
        assertTrue(vm.active)
        vm.onScreen("today")
        wait { if (vm.state.value == null) true else null }
        assertFalse(vm.active)
    }

    @Test
    fun theModelParsesTheCoresJson() {
        val m = SelectionModel.parse(JSONObject("""{"screen":"selection","ids":["b","a"],"listId":null,"open":1,"pinned":true,"priority":3,"toNote":true,"toTask":false}"""))
        assertEquals(SelectionModel(listOf("b", "a"), null, 1, true, priority = 3, toNote = true, toTask = false), m)
        // Theirs differ.
        assertNull(SelectionModel.parse(JSONObject("""{"ids":["b","a"],"listId":null,"open":1,"pinned":true,"priority":null}""")).priority)
        assertEquals(setOf("a", "b"), m.picked)
        assertNull(m.dates)
        val dated = SelectionModel.parse(
            JSONObject(
                """{"ids":["a"],"listId":"l","open":1,"pinned":false,"picker":{"start":null,"draft":false,""" +
                    """"quick":[{"kind":"tomorrow","date":"2026-12-18","on":false,"note":null}],"deadlineQuick":[],"countdown":null}}""",
            ),
        )
        assertEquals(listOf("2026-12-18"), dated.dates?.quick?.map { it.date })
        assertNull(dated.dates?.pickerStart)
        assertEquals("l", SelectionModel.parse(JSONObject("""{"ids":[],"listId":"l","open":0,"pinned":false}""")).listId)
        assertEquals(key("b", "a"), ScreenHub.canonical(JSONObject("""{"ids":["b","a"],"screen":"selection"}""")))
    }
}
