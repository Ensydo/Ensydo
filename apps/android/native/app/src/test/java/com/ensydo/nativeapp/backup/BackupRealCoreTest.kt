package com.ensydo.nativeapp.backup

import com.ensydo.nativeapp.core.AccountNote
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.HttpResponse
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.TransferNet
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.screens.RealCore
import java.io.File
import java.nio.file.Files
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/**
 * A local profile's backup end to end on the real core (the Rust library on the JVM: `-PrustLib`,
 * skipped without it): its recovery key noted, the backup written and zipped as Download does,
 * then unzipped and opened on a new device as the start screen's restore does, with its records.
 */
// @feature:backup.local-setup
// @feature:backup.download
// @feature:backup.restore
@RunWith(RobolectricTestRunner::class)
class BackupRealCoreTest {
    private val root = Files.createTempDirectory("backup-real").toFile()

    /** A device: its store, a core over it, and the account notes it ends flows with. */
    private inner class Device(name: String) : AutoCloseable {
        val notes = LinkedBlockingQueue<AccountNote>()
        val inboxes = LinkedBlockingQueue<SyncNote.InboxMade>()
        val dir = File(root, "$name-transfers")
        private val db = File(root, "$name.db")
        private val net = object : TransferNet {
            override fun upload(method: String, path: String, headers: List<Pair<String, String>>, file: File, sent: (Long, Long) -> Unit): HttpResponse = error("no network")
            override fun download(path: String, headers: List<Pair<String, String>>, file: File): HttpResponse = error("no network")
        }
        private val listener = object : DriverListener {
            override fun onSync(note: SyncNote) {
                if (note is SyncNote.InboxMade) inboxes.put(note)
            }
            override fun onAccount(note: AccountNote) {
                notes.put(note)
            }
            override fun onBrowse(browse: BrowseModel) = Unit
            override fun onScreens(changed: JSONArray) = Unit
        }
        val driver = Driver(
            Core.withSeed(random()),
            SqliteStore.open(db.path, newStorageKey(random()), random()),
            Http("", null),
            listener,
            Transfers(dir, File(root, "$name-kept"), net, File(root, "$name-local")) { null },
        )

        fun ask(event: String, fill: (JSONObject) -> Unit = {}): AccountNote {
            driver.send { JSONObject().put("feature", "account").put("event", event).put("now", NOW).also(fill) }
            return requireNotNull(notes.poll(30, TimeUnit.SECONDS)) { "no answer to $event" }
        }

        fun send(feature: String, event: String, fill: (JSONObject) -> Unit = {}) {
            driver.send { JSONObject().put("feature", feature).put("event", event).put("now", NOW).also(fill) }
        }

        override fun close() = driver.close()
    }

    @Test
    fun aLocalBackupDownloadedOpensOnANewDeviceWithItsRecords() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key: String
        val zip = File(root, "ensydo-backup.zip")
        val written: AccountNote.BackupWritten
        Device("a").use { a ->
            val user = UUID.randomUUID().toString()
            assertEquals(AccountNote.Unlocked(true), a.ask("startLocal") { it.put("userId", user) })
            a.send("sync", "open") { it.put("userId", user) }
            a.send("lists", "ensureInbox")
            // Written whole, so it's in the backup with its key.
            requireNotNull(a.inboxes.poll(30, TimeUnit.SECONDS)) { "no Inbox" }
            // No key noted yet: no backup, nobody could open it.
            assertEquals(AccountNote.BackupState(recoveryKnown = false), a.ask("backupState"))
            val write = { a.ask("writeBackup") { it.put("local", true).put("manifest", "m.json").put("records", "r.msgpack") } }
            assertEquals("no_recovery_key", (write() as AccountNote.Failed).code)
            key = (a.ask("localRecoveryKey") as AccountNote.NewRecoveryKey).key
            assertEquals(AccountNote.RecoveryKeySaved, a.ask("saveRecoveryKey") { it.put("typed", key) })
            assertEquals(AccountNote.BackupState(recoveryKnown = true), a.ask("backupState"))
            written = write() as AccountNote.BackupWritten
            assertTrue("records in the backup", written.records > 0)
            zip.outputStream().use { BackupZip.write(it, File(a.dir, "m.json"), File(a.dir, "r.msgpack"), NOW) }
        }
        Device("b").use { b ->
            BackupZip.read(zip, File(b.dir, "m.json"), File(b.dir, "r.msgpack"))
            val user = UUID.randomUUID().toString()
            val open = { k: String ->
                b.ask("openBackup") { it.put("userId", user).put("manifest", "m.json").put("records", "r.msgpack").put("recoveryKey", k) }
            }
            assertEquals("malformed_recovery_key", (open("not a key") as AccountNote.Failed).code)
            assertEquals(AccountNote.BackupOpened, open(key))
            b.send("sync", "open") { it.put("userId", user) }
            val restored = b.ask("restoreBackup") { it.put("manifest", "m.json").put("records", "r.msgpack").put("recoveryKey", key) }
            assertEquals(written.records, (restored as AccountNote.Restored).restored)
            // Its key is known on the new device: its next backup can be made at once.
            assertEquals(AccountNote.BackupState(recoveryKnown = true), b.ask("backupState"))
        }
    }

    private companion object {
        const val NOW = RealCore.NOON

        fun random() = ByteArray(32).also { SecureRandom().nextBytes(it) }
    }
}
