package com.ensydo.app

import com.ensydo.shared.Vault
import java.io.File
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class StoreTest : AppTest() {

    @Test
    fun enqueueStampsEntriesAndKeepsAGivenQid() {
        Store.enqueue(c, Store.entry("done", "a"))
        Store.enqueue(c, Store.entry("snooze", "b").put("qid", "mine"))
        val (first, second) = queued()
        assertEquals("a", first.getString("itemId"))
        assertTrue(first.getString("qid").isNotEmpty())
        assertTrue(first.getLong("at") > 0)
        assertEquals("mine", second.getString("qid"))
    }

    @Test
    fun entryWithoutItem() {
        val e = Store.entry("add", null)
        assertEquals("add", e.getString("type"))
        assertFalse(e.has("itemId"))
    }

    @Test
    fun ackDropsOnlyTheAppliedEntries() {
        for (q in listOf("1", "2", "3")) Store.enqueue(c, Store.entry("done", q).put("qid", q))
        Store.ack(c, JSONArray().put("1").put("3").put("unknown"))
        assertEquals(listOf("2"), queued().map { it.getString("qid") })
    }

    @Test
    fun aBadSnapshotIsRefusedAndTheGoodOneKept() {
        snapshot("locale" to "de")
        try {
            Store.setSnapshot(c, "{oops")
            fail("expected a JSONException")
        } catch (_: JSONException) {
        }
        assertEquals("de", Store.snapshot(c).getString("locale"))
    }

    @Test
    fun clearForgetsEverything() {
        snapshot("today" to JSONArray())
        Store.enqueue(c, Store.entry("done", "a"))
        Store.prefs(c).edit().putBoolean("quickAddNotification", true).apply()
        val shares = PendingShares.of(c)
        shares.add("t", "secret", listOf(PendingShares.Incoming("a.txt", "text/plain") { "hi".byteInputStream() }))
        Store.clear(c)
        assertEquals(0, shares.read().length())
        assertFalse(File(c.filesDir, "shared").exists())
        assertEquals(0, Store.snapshot(c).length())
        assertEquals(0, Store.queue(c).length())
        assertFalse(Store.prefs(c).getBoolean("quickAddNotification", false))
    }

    @Test
    fun clearTakesTheAccountsNoticesAway() {
        // Logging out left others' comments and file names in the shade.
        val nm = c.getSystemService(android.app.NotificationManager::class.java)
        ActivityNotice.show(c, "task:t1", "Anna commented", "the comment", "t1")
        DownloadNotice.show(c, android.net.Uri.parse("content://downloads/1"), "Invoice.pdf", "application/pdf")
        BackupNotice.finish(c, null, false)
        assertTrue(nm.activeNotifications.size >= 3)
        Store.clear(c)
        assertEquals(emptyList<String>(), nm.activeNotifications.map { "${it.tag}/${it.id}" })
    }

    @Test
    fun nothingStoredReadsAsEmpty() {
        assertEquals(JSONObject().toString(), Store.snapshot(c).toString())
        assertEquals(0, Store.queue(c).length())
    }

    @Test
    fun theSnapshotAndQueueAreSealedByTheKeystore() {
        snapshot("reminders" to org.json.JSONArray().put(JSONObject().put("title", "Secret dentist")))
        Store.enqueue(c, Store.entry("add", null).put("title", "Secret groceries"))
        val dir = File(c.filesDir, "native")
        for (name in listOf("snapshot.json", "queue.json")) {
            val stored = File(dir, name).readText()
            assertTrue(name, stored.startsWith("ks1:"))
            assertFalse(name, stored.contains("Secret"))
        }
        assertEquals(
            "Secret dentist",
            Store.snapshot(c).getJSONArray("reminders").getJSONObject(0).getString("title"),
        )
        assertEquals("Secret groceries", queued().single().getString("title"))
    }

    @Test
    fun filesFromBeforeReadAsTheyAreAndAnotherPhonesReadAsNone() {
        val dir = File(c.filesDir, "native").apply { mkdirs() }
        File(dir, "snapshot.json").writeText("""{"lang":"de"}""")
        File(dir, "queue.json").writeText("""[{"type":"done","itemId":"a","qid":"q1"}]""")
        assertEquals("de", Store.snapshot(c).getString("lang"))
        assertEquals(listOf("q1"), queued().map { it.getString("qid") })
        // A change seals what was there, keeping it
        Store.enqueue(c, Store.entry("done", "b").put("qid", "q2"))
        assertTrue(File(dir, "queue.json").readText().startsWith("ks1:"))
        assertEquals(listOf("q1", "q2"), queued().map { it.getString("qid") })
        Store.setSnapshot(c, """{"lang":"de"}""")
        assertTrue(File(dir, "snapshot.json").readText().startsWith("ks1:"))
        // Moved to another phone (its Keystore key isn't this one): nothing to show, no crash
        Vault.testKey = AppTest.testVaultKey()
        assertEquals(0, Store.snapshot(c).length())
        assertEquals(0, Store.queue(c).length())
    }

    @Test
    fun aKeystoreFailureNeverEmptiesTheQueue() {
        Store.enqueue(c, Store.entry("add", null).put("qid", "keep"))
        val dir = File(c.filesDir, "native")
        val before = File(dir, "queue.json").readText()
        Vault.testKey = javax.crypto.spec.SecretKeySpec(ByteArray(7), "AES")
        try {
            Store.ack(c, org.json.JSONArray().put("other"))
        } catch (_: Exception) {
            // refused
        }
        assertEquals(before, File(dir, "queue.json").readText())
    }
}
