package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.AddFrom
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.dates.WhenEdit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A new task's picks (Xy5okTUc): each tap goes to the core with the picks of the answer before
 * it, in the order tapped, and the core's answer is what the card shows.
 */
@RunWith(RobolectricTestRunner::class)
class DraftPicksTest {
    /** A core that keeps the picks as a list of the taps' kinds. */
    internal class Core : ScreenSource {
        val inputs = CopyOnWriteArrayList<JSONObject>()

        override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
        override fun read(key: String): String? = null
        override fun send(event: () -> JSONObject) = Unit

        override fun draftCard(input: String): String {
            val i = JSONObject(input)
            inputs += i
            val fields = JSONObject(i.getJSONObject("picks").toString())
            val taps = fields.optString("taps")
            val edit = i.optJSONObject("edit")
            if (edit != null) fields.put("taps", taps + edit.getString("pick")[0])
            val priority = if (edit?.getString("pick") == "priority") edit.getInt("priority") else 0
            val row = JSONObject().put("id", "").put("title", "").put("done", false).put("priority", priority)
            // A `~garden` in the title sends it there (the core's `goes`).
            val text = i.optJSONObject("title")?.getJSONObject("input")?.optString("text").orEmpty()
            return JSONObject().put("picks", fields).put("card", JSONObject().put("row", row))
                .put("goes", if ("~garden" in text) "garden" else JSONObject.NULL)
                // `~journal` is a notebook here: the core says it's a note.
                .put("note", "~journal" in text).toString()
        }
    }

    private fun until(check: () -> Boolean) = runBlocking { withTimeout(5_000) { while (!check()) delay(5) } }

    @Test
    fun tapsGoInOrderEachFromTheLastAnswer() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, "l1", AddFrom { JSONObject().put("from", "today") }, CoroutineScope(job), now = { 42L })
        picks.editWhen(WhenEdit.NoStart)
        picks.tag("home", true)
        picks.assign("u2")
        picks.priority(2)
        until { core.inputs.size == 5 && picks.card?.facts?.priority == 2 }
        job.cancel()
        // The first asks for the empty card; each tap then starts from the picks before it.
        assertEquals(listOf("", "", "w", "wt", "wta"), core.inputs.map { it.getJSONObject("picks").optString("taps") })
        val last = core.inputs.last()
        assertEquals("l1", last.getString("list"))
        assertEquals(42L, last.getLong("now"))
        assertEquals(JSONObject().put("pick", "priority").put("priority", 2).toString(), last.getJSONObject("edit").toString())
        assertEquals("u2", core.inputs[3].getJSONObject("edit").getString("assignee"))
        assertEquals("noStart", core.inputs[1].getJSONObject("edit").getString("edit"))
        assertEquals("wtap", JSONObject(picks.picks).getString("taps"))
        assertEquals("today", last.getJSONObject("title").getJSONObject("from").getString("from"))
    }

    /** ✓ right after a tap: the add waits for its answer; after the card has gone, nothing more is asked. */
    @Test
    fun settledWaitsForTheTapsBeforeIt() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, null, AddFrom { JSONObject().put("from", "other") }, CoroutineScope(job), now = { 1L })
        picks.retitle("Shop tomorrow", emptyList())
        picks.priority(3)
        val settled = runBlocking { withTimeout(5_000) { picks.settled() } }
        assertEquals("p", JSONObject(settled).getString("taps"))
        assertEquals("Shop tomorrow", core.inputs.last().getJSONObject("title").getJSONObject("input").getString("text"))
        picks.close()
        picks.tag("x", true)
        assertEquals(settled, runBlocking { picks.settled() })
        job.cancel()
    }

    /** A `~list` in the title: the card's place says where it goes, the note's marks read as a note's. */
    // @feature:tasks.quick-add-parsing
    @Test
    fun theTitlesListIsWhereItGoes() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, "inbox", AddFrom { JSONObject().put("from", "other") }, CoroutineScope(job), now = { 1L }, note = true)
        picks.retitle("Mow ~garden", emptyList())
        until { picks.goes == "garden" }
        assertEquals(true, core.inputs.last().getJSONObject("title").getJSONObject("input").getBoolean("note"))
        picks.retitle("Mow", emptyList())
        until { core.inputs.size == 3 && picks.goes == null }
        job.cancel()
    }

    /** Sent into a notebook, the card is a note's, and stays one when the mark goes (the web's `kind`). */
    // @feature:tasks.quick-add-parsing
    @Test
    fun aNotebookMakesItANoteForGood() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, "inbox", AddFrom { JSONObject().put("from", "other") }, CoroutineScope(job), now = { 1L })
        picks.retitle("Ideas ~journal", emptyList())
        until { picks.note }
        picks.retitle("Ideas", emptyList())
        until { core.inputs.size == 3 }
        until { picks.card != null && core.inputs.last().getJSONObject("title").getJSONObject("input").getBoolean("note") }
        assertEquals(true, picks.note)
        job.cancel()
    }

    /** A kept draft's picks: the card starts again from them, after the taps before; "{}" starts empty. */
    // @feature:tasks.draft-kept
    @Test
    fun restoreStartsAgainFromThePicksGiven() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, "inbox", AddFrom { JSONObject().put("from", "other") }, CoroutineScope(job), now = { 1L })
        picks.priority(1)
        picks.restore("""{"taps":"wt"}""")
        picks.tag("home", true)
        assertEquals("wtt", JSONObject(runBlocking { withTimeout(5_000) { picks.settled() } }).getString("taps"))
        // The restore asks for the card from its picks, the tap after it starts from there.
        assertEquals(listOf("", "", "wt", "wt"), core.inputs.map { it.getJSONObject("picks").optString("taps") })
        assertEquals(false, core.inputs[2].has("edit"))
        picks.restore("{}")
        assertEquals("", JSONObject(runBlocking { withTimeout(5_000) { picks.settled() } }).optString("taps"))
        job.cancel()
    }

    /** Its files go to the core with every step: the card's rows are the core's. */
    // @feature:tasks.add-card-picks
    @Test
    fun itsFilesGoAlong() {
        val core = Core()
        val job = Job()
        val picks = DraftPicks(core, "l1", AddFrom { JSONObject().put("from", "today") }, CoroutineScope(job), now = { 1L })
        picks.files(listOf(DraftFile("f1", android.net.Uri.EMPTY, "Offer.pdf", 7, "application/pdf")))
        until { core.inputs.size == 2 }
        picks.priority(2)
        until { core.inputs.size == 3 }
        val sent = core.inputs.last().getJSONArray("files").getJSONObject(0)
        assertEquals(listOf("f1", "Offer.pdf", "application/pdf", 7), listOf("id", "name", "type", "size").map(sent::get))
        job.cancel()
    }
}
