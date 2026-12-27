package com.ensydo.nativeapp.movein

import android.app.Application
import android.database.sqlite.SQLiteDatabase
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.KeptDraft
import com.ensydo.nativeapp.KeptDrafts
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.core.TakenFiles
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.SqliteStore

/** What the Capacitor app hadn't finished comes along (s0w7UGSM): drafts, drawings, shares, its queue. */
@RunWith(RobolectricTestRunner::class)
class LeftoversTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val db = File(app.noBackupFilesDir, AppViewModel.DB)
    private val taken = TakenFiles(TakenFiles.dirOf(app))

    @Before
    fun oldApp() {
        assumeTrue(RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        MoveGate.forget()
        MoveGate.successor = { true }
        // FileProvider keeps the first test's folders, and Robolectric gives each test its own.
        FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }.let { (it.get(null) as MutableMap<*, *>).clear() }
        File(app.dataDir, "app_webview").mkdirs()
    }

    @After
    fun noKey() {
        Vault.testKey = null
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private class Stop : Error()

    private fun move(old: OldData, step: (String) -> Unit = {}) = runBlocking { Mover(app, { use -> use(old) }, { Long.MAX_VALUE }, step).run() }

    /** A profile on this phone only, with nothing left to do. */
    private fun profile() = FakeOldData().apply {
        local["ensydo:me"] = """{"id":"p1","local":true,"email":null}"""
        table("ensydo-p1", "records", emptyList())
        meta(
            "ensydo-p1",
            "localKey" to STORAGE,
            "localKeys" to JSONObject().put("masterKey", Base64.encodeToString(ByteArray(32) { 3 }, Base64.NO_WRAP)).put("recoveryKnown", false).toString(),
            "payloadSchema" to "4",
        )
    }

    private fun FakeOldData.drafts(vararg rows: JSONObject) = table("ensydo-p1", "drafts", rows.toList())

    private fun sealed(key: String, hex: String) = JSONObject().put("key", key).put("s", blob(hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray(), null))

    private fun blob(bytes: ByteArray, type: String?) = JSONObject().put("\$b", Base64.encodeToString(bytes, Base64.NO_WRAP)).put("\$blob", type)

    private fun draft(key: String, draft: Any, vararg files: JSONObject) =
        JSONObject().put("key", key).put("draft", draft).put("files", JSONArray(files.toList())).put("at", 5)

    private fun file(name: String, type: String, bytes: ByteArray) =
        JSONObject().put("name", name).put("type", type).put("lastModified", 1).put("data", blob(bytes, type))

    private fun comment(task: String): String? = SqliteStore.open(db.path, DeviceKeys(app).storageKey(db), DeviceKeys.random32()).use { s ->
        val a = JSONObject(s.answer(JSONObject().put("effect", "storage").put("op", "getMeta").put("key", "commentDraft:$task").toString(), ByteArray(0)).json)
        if (a.isNull("value")) null else a.getString("value")
    }

    private fun kept(): KeptDraft? = KeptDraft.read(Vault.readSealed(File(app.noBackupFilesDir, KeptDrafts.FILE)))

    private fun native(path: String, json: Any) = File(app.filesDir, path).let {
        it.parentFile!!.mkdirs()
        Vault.writeSealed(it, json.toString())
    }

    private fun share(id: String, task: String?, vararg files: Pair<String, ByteArray>): JSONObject {
        val list = files.mapIndexed { i, (name, bytes) ->
            val f = File(app.filesDir, "shared/$id/$i-${name.replace('/', '_')}").apply { parentFile!!.mkdirs(); writeBytes(bytes) }
            JSONObject().put("path", f.absolutePath).put("name", name).put("type", "application/pdf").put("size", bytes.size)
        }
        return JSONObject().put("id", id).put("title", "A page").put("text", "https://example.org").put("taskId", task ?: JSONObject.NULL).put("files", JSONArray(list))
    }

    @Test
    fun commentsBeingWrittenComeAlongSealedOrNot() {
        val old = profile()
        old.drafts(draft("comment:t1", "Half a *thought*"), sealed("comment:t2", COMMENT), draft("comment:t3", "  "))
        assertEquals(Moved.Done(0), move(old))
        assertEquals("Half a *thought*", comment("t1"))
        assertEquals("Sealed *words* äß🎉", comment("t2"))
        assertNull(comment("t3"))
    }

    @Test
    fun aNewTaskBeingWrittenComesAlongWithItsFiles() {
        val lines = JSONObject()
            .put("b", JSONObject().put("text", "Second").put("order", "a1").put("done", "2026-12-01T10:00:00Z").put("deletedAt", JSONObject.NULL))
            .put("a", JSONObject().put("text", "First").put("order", "a0").put("done", JSONObject.NULL).put("deletedAt", JSONObject.NULL))
            .put("c", JSONObject().put("text", "Gone").put("order", "a2").put("done", JSONObject.NULL).put("deletedAt", "2026-12-01T10:00:00Z"))
        val start = JSONObject().put("date", "2027-01-04").put("time", JSONObject.NULL)
        val contents = JSONObject().put("title", "Paint the shed tomorrow").put("body", "Green").put("listId", "L").put("start", start)
            .put("reminders", JSONArray(listOf(0))).put("repeat", JSONObject.NULL).put("deadline", JSONObject.NULL).put("deadlineReminders", JSONArray())
            .put("someday", false).put("duration", 30).put("evening", false).put("tags", JSONArray(listOf("home"))).put("assignee", JSONObject.NULL)
            .put("checklistMode", true).put("picked", true).put("ignored", JSONArray(listOf("tomorrow"))).put("pickedPriority", 2).put("lines", lines)
        val old = profile()
        val big = ByteArray(1000) { it.toByte() }
        old.drafts(draft("new", contents), draft("new:files", JSONObject.NULL, file("Plan.pdf", "application/pdf", big), file("../x", "", byteArrayOf(9))))
        assertEquals(Moved.Done(0), move(old))
        val d = kept()!!
        assertEquals("Paint the shed tomorrow", d.title)
        assertEquals("Green", d.body)
        assertEquals(listOf("tomorrow"), d.ignored)
        assertEquals("L", d.list)
        assertEquals(listOf("First" to false, "Second" to true), d.lines.map { it.text to it.done })
        val picks = JSONObject(d.picks)
        assertEquals(setOf("start", "someday", "evening", "repeat", "reminders", "duration", "tags", "priority"), picks.keys().asSequence().toSet())
        assertEquals("2027-01-04", picks.getJSONObject("start").getString("date"))
        assertEquals(2, picks.getInt("priority"))
        // Its files are this app's own, so adding the task attaches them.
        assertEquals(listOf("Plan.pdf", "_x"), d.lasting.map { it.name })
        assertArrayEquals(big, taken.own(d.lasting[0].path!!)!!.readBytes())
        assertEquals("content", d.lasting[0].uri.scheme)
        assertTrue(taken.leftovers().isEmpty())
        // Not in the clear. The whole title: a short word turns up in base64 by chance (Iwe9Er4F), its spaces never do.
        val stored = File(app.noBackupFilesDir, KeptDrafts.FILE).readText()
        assertTrue(Vault.isSealed(stored))
        assertFalse(d.title in stored)
    }

    /** Files alone, sealed as the web seals them: a Blob inside the sealed value. */
    @Test
    fun aSealedDraftsFilesComeAlong() {
        val old = profile()
        old.drafts(sealed("new:files", FILES))
        assertEquals(Moved.Done(0), move(old))
        val f = kept()!!.lasting.single()
        assertEquals("a.pdf", f.name)
        assertArrayEquals(byteArrayOf(1, 2, 3), File(f.path!!).readBytes())
    }

    /** Dates read from the title are read again here: only what was picked by hand is taken. */
    @Test
    fun whatWasReadFromTheTitleIsntAPick() {
        val c = JSONObject().put("title", "Call tomorrow").put("start", JSONObject().put("date", "2026-12-27")).put("picked", false).put("pickedPriority", JSONObject.NULL)
        assertEquals("{}", Leftovers.keptDraft(c, emptyList()).picks)
        // An older version's name for the start date.
        val older = JSONObject().put("title", "Call").put("due", JSONObject().put("date", "2026-12-27")).put("picked", true)
        assertEquals("2026-12-27", JSONObject(Leftovers.keptDraft(older, emptyList()).picks).getJSONObject("start").getString("date"))
    }

    @Test
    fun aDrawingNotUploadedWaitsAtItsTask() {
        val old = profile()
        val p = JSONObject().put("owner", JSONObject().put("id", "t1").put("taskId", "t1").put("listId", "L")).put("name", "Plan.excalidraw").put("addedAt", "x").put("seen", JSONArray(listOf("att1"))).put("at", 5)
        old.drafts(draft("drawing:t1:x", p, file("Plan.excalidraw", AttachActions.DRAWING_TYPE, "{\"elements\":[]}".toByteArray())))
        assertEquals(Moved.Done(0), move(old))
        val (f, item) = taken.leftovers().single()
        assertEquals("t1", item)
        assertEquals("{\"elements\":[]}", f.readText())
        assertEquals("att1", taken.replaces(f)!!.id)
        assertEquals(AttachActions.DRAWING_TYPE, taken.replaces(f)!!.type)
    }

    @Test
    fun aDraftThatDoesntOpenIsCounted() {
        val old = profile()
        old.drafts(sealed("comment:other", COMMENT), draft("drawing:t1:x", "not a drawing"), draft("comment:t1", "Good"))
        assertEquals(Moved.Done(2), move(old))
        assertEquals("Good", comment("t1"))
    }

    @Test
    fun sharedFilesGoToTheirTaskOrMakeIt() {
        native("shared/pending.json", JSONArray(listOf(share(SHARE, null, "Bill.pdf" to byteArrayOf(1, 2)), share("0f0e8d3c-55a3-4b52-9d0e-2b1c1f6f7a10", "t1", "a/b.pdf" to byteArrayOf(3)))))
        val before = File(app.filesDir, "shared").walk().filter { it.isFile }.map { it.path to it.readBytes().toList() }.toList()
        assertEquals(Moved.Done(0), move(profile()))
        assertEquals(mapOf("Bill.pdf" to SHARE, "a_b.pdf" to "t1"), taken.leftovers().associate { (f, item) -> f.name to item })
        val add = QuickAdds.waiting(app).single()
        assertEquals(SHARE, add.id)
        assertEquals("shared", add.event.getString("event"))
        assertEquals(SHARE, add.event.getString("id"))
        assertEquals("[\"Bill.pdf\"]", add.event.getJSONArray("files").toString())
        // Only read.
        assertEquals(before, File(app.filesDir, "shared").walk().filter { it.isFile }.map { it.path to it.readBytes().toList() }.toList())
    }

    /** A path that leads elsewhere, or to nothing, is no shared file. */
    @Test
    fun onlySharedFilesAreCopied() {
        val outside = File(app.filesDir, "other.pdf").apply { writeText("no") }
        val s = share(SHARE, "t1", "Bill.pdf" to byteArrayOf(1))
        for (path in listOf(outside.path, app.filesDir.path + "/shared/../other.pdf", app.filesDir.path + "/shared/gone.pdf")) {
            s.getJSONArray("files").put(JSONObject().put("path", path).put("name", "x.pdf"))
        }
        native("shared/pending.json", JSONArray(listOf(s)))
        assertEquals(Moved.Done(3), move(profile()))
        assertEquals(listOf("Bill.pdf"), taken.leftovers().map { it.first.name })
    }

    private fun entry(type: String, qid: String) = JSONObject().put("type", type).put("qid", qid).put("at", 1_000_000L)

    @Test
    fun whatWasTypedAndTappedOutsideTheAppIsStillDone() {
        native(
            "native/queue.json",
            JSONArray(
                listOf(
                    entry("add", SHARE).put("title", "Milk tomorrow").put("body", "Oat").put("list", "L"),
                    entry("add", "applied").put("title", "Already there"),
                    entry("done", "q1").put("itemId", "t1").put("occ", "2026-12-26"),
                    entry("snooze", "q2").put("itemId", "t2").put("until", 1_000_000L + 15 * 60_000).put("fireAt", 950_000L),
                    entry("snooze", "q3").put("itemId", "t3").put("until", 1_000_000L + 9 * 3_600_000),
                    entry("reminderSeen", "q4").put("itemId", "t4").put("fireAt", 900_000L),
                    entry("activitySeen", "q5").put("marks", JSONArray()),
                ),
            ),
        )
        val old = profile()
        old.table("ensydo-p1", "meta", old.dbs["ensydo-p1"]!!["meta"]!! + JSONObject().put("key", "nativeApplied").put("value", "[\"applied\"]"))
        // Cut short once: nothing is there twice.
        assertThrows(Stop::class.java) { move(old) { if (it == "leftovers") throw Stop() } }
        assertEquals(Moved.Done(0), move(old))
        val add = QuickAdds.waiting(app).single()
        assertEquals(SHARE, add.id)
        assertEquals("Milk tomorrow", add.event.getString("title"))
        assertEquals("Oat", add.event.getString("body"))
        assertEquals("L", add.event.getString("list"))
        assertEquals(1_000_000L, add.event.getLong("typed"))
        val taps = PendingActions.all(app).map { it.event }
        assertEquals(listOf("done", "snooze", "snooze", "seen"), taps.map { it.getString("event") })
        assertEquals("2026-12-26", taps[0].getString("occ"))
        assertEquals(listOf("short", "morning"), taps.subList(1, 3).map { it.getString("until") })
        // A snooze queued before the old app kept its reminder's time has none.
        assertEquals(listOf(950_000L, 0L, 900_000L), taps.subList(1, 4).map { it.getLong("at") })
    }

    /** The phone's key is gone, or the file is broken: said, never taken for empty. */
    @Test
    fun aQueueThatDoesntOpenIsCounted() {
        val f = File(app.filesDir, "native/queue.json").apply { parentFile!!.mkdirs() }
        f.writeText("{broken")
        assertEquals(Moved.Done(1), move(profile()))
    }

    /** Typed with nobody signed in: there's nobody to keep it for, so it's said and stays. */
    @Test
    fun whatNobodyIsSignedInForStays() {
        native("native/queue.json", JSONArray(listOf(entry("add", SHARE).put("title", "Milk"), entry("activitySeen", "q5"))))
        assertEquals(Moved.Done(1), move(FakeOldData()))
        assertTrue(File(app.filesDir, "native/queue.json").exists())
    }

    /** Signed in, and its database never made: its session, and what waits for it. */
    @Test
    fun whatWaitsForAnAccountNeverOpenedHereComesAlong() {
        native("native/queue.json", JSONArray(listOf(entry("add", SHARE).put("title", "Milk"))))
        val old = FakeOldData()
        old.local["ensydo:me"] = """{"id":"p2","local":true}"""
        assertEquals(Moved.Done(0), move(old))
        assertEquals(listOf(SHARE), QuickAdds.waiting(app).map { it.id })
    }

    /** What the store notes as taken: a move after an undo (native-switch.md) knows it by that. */
    private fun notes(): Set<String> = SQLiteDatabase.openDatabase(db.path, null, SQLiteDatabase.OPEN_READWRITE).use { d ->
        d.rawQuery("select id from moved_rows where id like 'extra%'", null).use { c -> buildSet { while (c.moveToNext()) add(c.getString(0).replace('\u0000', ' ')) } }
    }

    @Test
    fun whatIsTakenIsNotedAndWhatIsLeftIsnt() {
        val old = profile()
        old.drafts(
            draft("comment:t1", "Words"),
            draft("new", JSONObject().put("title", "Paint")),
            draft("drawing:d1", JSONObject().put("name", "Plan").put("owner", JSONObject().put("id", "t2")), file("Plan", AttachActions.DRAWING_TYPE, byteArrayOf(1))),
            draft("drawing:d2", JSONObject().put("name", "Nobody's"), file("Plan", AttachActions.DRAWING_TYPE, byteArrayOf(1))),
        )
        native("native/queue.json", JSONArray(listOf(entry("add", "q1").put("title", "Milk"), entry("done", "q2").put("itemId", "t1"), entry("add", "q3"))))
        native("shared/pending.json", JSONArray(listOf(share("s1", "t1", "a.pdf" to byteArrayOf(1)))))
        assertEquals(Moved.Done(2), move(old))
        assertEquals(setOf("extra draft commentDraft:t1", "extra draft new", "extra draft drawing:d1", "extra queue q1", "extra queue q2", "extra shared s1"), notes())
    }

    @Test
    fun namesAndIdsAreMadeSafe() {
        assertEquals("a_b.pdf", Leftovers.nameOf("a/b.pdf", ""))
        assertEquals("item", Leftovers.nameOf(".item", ""))
        assertEquals("File", Leftovers.nameOf("", ""))
        val long = Leftovers.nameOf("🎉".repeat(100) + ".pdf", "")
        assertTrue(long.toByteArray().size <= 200 && long.endsWith("🎉.pdf"))
        assertEquals(SHARE, Leftovers.uuid(SHARE))
        assertEquals(Leftovers.uuid("x"), Leftovers.uuid("x"))
        assertEquals("application/pdf", AttachActions.mimeOf("a.pdf"))
        assertEquals("image/jpeg", AttachActions.mimeOf("a.JPG"))
        assertEquals("application/octet-stream", AttachActions.mimeOf("File"))
    }

    private companion object {
        const val SHARE = "0b8e8d3c-55a3-4b52-9d0e-2b1c1f6f7a10"

        /** The key of the kernel's test data (fixtures/local.fixture.json); the core sealed the two rows below with it. */
        const val STORAGE = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194="
        const val COMMENT = "a3925b0139f398551daf0828d46f075d5d8b98cf26ee1f19d6e50325035137a318675a950dabfae167eb940c73024fe37314371f1d0b78b887a704a9c6a8a8a4cb0f8acd1b1f89239399403e310c89fd8de1dfa7722d7290299dada32d"
        const val FILES = "97e0973ef6bb0e82e710dac982f1d21b7d3555b54e80471f282771a878718937be2b5abb26ad400e827ab6fa2f03e6d2eacb53d922afd5b07fad63e38aba93c3beeea1a45bb2a0cd542a4e6066676b58119cc1003fd875a8741f6255adeedd0f534da713bd7cf55acaab23f4d66d551ec30898fcaaaf06e566a6fd02fbac06a993012b5c4b3f98b82ee412aea6c79e1571ac9734d248733387f5bb6f231f3d64b4ebcbc90d7ae94c1eb40e721ae2cb430751d2b84cb418d534dc61"
    }
}
