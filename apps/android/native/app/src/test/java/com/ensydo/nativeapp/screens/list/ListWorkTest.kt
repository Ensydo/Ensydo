package com.ensydo.nativeapp.screens.list

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composer
import androidx.compose.runtime.CompositionTracer
import androidx.compose.runtime.InternalComposeTracingApi
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.PhoneTouch
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.lucide.List
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/**
 * A long list costs what its screen shows, not what it holds: the same steps (open, scroll, a
 * sync, a check-off, a drag, a fold) compose the same functions as often with 5,000 tasks as with
 * a few, and a drag's moves don't allocate by the list's length. Counted with Compose's own
 * tracer, so the app carries nothing for it. Run with `-i` it prints the numbers.
 */
@OptIn(InternalComposeTracingApi::class)
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ListWorkTest : NotesComposeTest() {
    /** What a step cost: how often each of the app's composables ran, and what it allocated on the main thread. */
    private data class Work(val composed: Map<String, Int>, val kb: Long)

    private val counts = java.util.TreeMap<String, Int>()
    private var on = false

    private inner class Counter : CompositionTracer {
        override fun isTraceInProgress() = on
        override fun traceEventStart(key: Int, dirty1: Int, dirty2: Int, info: String) {
            if (info.startsWith(APP)) counts.merge(info.substringAfter(APP).substringBefore(" ("), 1, Int::plus)
        }
        override fun traceEventEnd() = Unit
    }

    @After
    fun off() {
        on = false
    }

    // Not in the Android SDK the tests compile against, but the JVM they run on has it.
    private val threads = Class.forName("java.lang.management.ManagementFactory").getMethod("getThreadMXBean").invoke(null)
    private val allocated = Class.forName("com.sun.management.ThreadMXBean").getMethod("getThreadAllocatedBytes", Long::class.javaPrimitiveType)
    private fun bytes() = allocated.invoke(threads, Thread.currentThread().id) as Long

    private fun measure(name: String, into: MutableMap<String, Work>, body: () -> Unit) {
        counts.clear()
        on = true
        val before = bytes()
        val start = System.nanoTime()
        body()
        rule.waitForIdle()
        val ms = (System.nanoTime() - start) / 1_000_000
        on = false
        into[name] = Work(counts.toMap(), (bytes() - before) / 1024)
        println("$name: ${counts.values.sum()} composed, $ms ms, ${into[name]!!.kb} kB; $counts")
    }

    private fun model(n: Int, from: Int, done: Set<Int> = emptySet(), sections: Int = 1): ListModel {
        val per = n / sections
        val parts = JSONArray()
        for (s in 0 until sections) parts.put(
            JSONObject().put("key", "sec:s$s").put("at", s * (per + 1) + 1).put("rows", per).put("open", per)
                .put("head", JSONObject().put("head", JSONObject().put("kind", "section").put("id", "s$s").put("name", "Section $s"))),
        )
        val items = JSONArray()
        for (i in from until minOf(from + 90, n + sections)) {
            val s = i / (per + 1)
            if (i % (per + 1) == 0) items.put(JSONObject().put("head", JSONObject())) else items.put(
                JSONObject().put("row", JSONObject().put("depth", 0).put("task", JSONObject().put("id", "t$i").put("title", "Task number $i").put("done", i in done)
                    .put("listId", "l").put("listName", "Work").put("tags", JSONArray(listOf("home"))))),
            )
        }
        return ListModel.parse(
            JSONObject().put("id", "l").put("name", "Work").put("count", n + sections).put("from", from).put("items", items).put("parts", parts)
                .put("options", JSONObject().put("group", "section").put("sort", "manual").put("dir", "asc").put("doneMode", "off").put("groupings", JSONArray()).put("sortings", JSONArray())),
        )
    }

    private class Size(val tasks: Int, val sections: Int) {
        val from = (tasks + sections - 202).coerceAtLeast(0)
        val state = LazyListState(from + 12 + from / (tasks / sections + 1))
    }

    /** The same steps on a list of each size, in one composition; the first is run once before, to warm up. */
    private fun steps(sizes: List<Size>): List<Map<String, Work>> {
        Composer.setTracer(Counter())
        val ui = Chrome()
        var size by mutableStateOf<Size?>(null)
        var m by mutableStateOf<ListModel?>(null)
        var folded by mutableStateOf(emptySet<String>())
        rule.setContent {
            PhoneTouch {
                EnsydoTheme {
                    Box(Modifier.fillMaxSize().background(LocalColors.current.background)) {
                        size?.let { s ->
                            key(s) {
                                ListContent(
                                    ScreenState.Ready(m!!), folded, ui, PageHead("Work", LucidePaths.List, LocalColors.current.foreground), "route-list", s.state,
                                    {}, { _, _ -> }, {}, {}, {}, { folded = folded + it }, {}, onDrop = { _, _ -> },
                                )
                            }
                        }
                    }
                }
            }
        }
        return sizes.map { s ->
            val out = LinkedHashMap<String, Work>()
            fun rows(from: Int = s.from, done: Set<Int> = emptySet()) = model(s.tasks, from, done, s.sections)
            size = null
            folded = emptySet()
            rule.waitForIdle()
            val first = rows()
            println("${s.tasks} tasks in ${s.sections} sections")
            measure("open", out) { m = first; size = s }
            measure("scroll", out) { repeat(20) { rule.runOnIdle { s.state.dispatchRawDelta(30f) } } }
            // A row in the middle of the screen.
            val task = s.state.layoutInfo.run {
                visibleItemsInfo.filter { "/t" in it.key.toString() }.minBy { abs(it.offset + it.size / 2 - (viewportStartOffset + viewportEndOffset) / 2) }
            }.key.toString().substringAfter("/t").toInt()
            measure("same model", out) { m = rows() }
            measure("window moved", out) { m = rows(s.from + 3) }
            measure("ticked", out) { m = rows(s.from + 3, setOf(task)) }
            measure("card", out) { ui.cardTaskId = "t$task"; rule.waitForIdle(); ui.cardTaskId = null }
            measure("another's check-off", out) { ui.checkOff = "none"; rule.waitForIdle(); ui.checkOff = null }
            val row = rule.onNodeWithTag("task-t$task")
            measure("lift", out) {
                row.performTouchInput { down(Offset(300f, 20f)); advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50); moveBy(Offset(0f, 5f)) }
            }
            measure("drag", out) { repeat(40) { row.performTouchInput { moveBy(Offset(0f, 6f)) }; rule.waitForIdle() } }
            row.performTouchInput { cancel() }
            rule.waitForIdle()
            measure("fold", out) { folded = setOf("s0") }
            out
        }
    }

    /** Each step composes the same on every size, and allocates about the same. */
    private fun assertSame(sizes: List<Size>) {
        val all = steps(listOf(sizes.first().let { Size(it.tasks, it.sections) }) + sizes).drop(1)
        val small = all.first()
        all.drop(1).forEachIndexed { i, big ->
            val at = "with ${sizes[i + 1].tasks} tasks"
            for ((step, work) in big) {
                assertEquals("$step $at", small[step]!!.composed, work.composed)
                assertTrue("$step $at allocated ${work.kb} kB, not ${small[step]!!.kb}", work.kb <= small[step]!!.kb * 2 + 1024)
            }
        }
    }

    // @feature:tasks.drag-reorder
    @Test
    fun `a long list composes and allocates no more than a short one`() = assertSame(listOf(Size(300, 1), Size(1000, 1), Size(5000, 1)))

    @Test
    fun `nor does one with many sections`() = assertSame(listOf(Size(500, 5), Size(5000, 50)))

    /** Another row's card, check-off or flash is none of a row's business. */
    @Test
    fun `a row recomposes only for its own task`() {
        val work = steps(listOf(Size(300, 1), Size(300, 1))).last()
        for (step in listOf("card", "another's check-off", "same model")) assertEquals(step, null, work[step]!!.composed[ROW])
        assertEquals("ticked", true, work["ticked"]!!.composed[ROW]!! <= 2)
    }

    private companion object {
        const val APP = "com.ensydo.nativeapp."
        const val ROW = "ui.TaskRow"
    }
}
