package com.ensydo.nativeapp.backup

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.OpenableColumns
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.onboarding.StartWays
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * A backup restored into a new account, as the web does it (backup.spec.ts): on a fresh phone the
 * start screen's Restore from backup sets it up without an account, and where sync is sold it's
 * offered once (the web's `offerSyncAfterRestore`); its Start syncing takes the restored profile
 * out of its store on its way into a new account (Start syncing's move, LocalMove). On the real
 * core (`-PrustLib`, skipped without it); no server is asked.
 */
@RunWith(RobolectricTestRunner::class)
class RestoreSyncOfferRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private val zip by lazy { File(app.cacheDir, "phone-${System.nanoTime()}.zip") }
    private val uri = Uri.parse("content://com.ensydo.test.restore/phone.zip")

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        shadowOf(app.contentResolver).registerOutputStreamSupplier(uri) { FileOutputStream(zip) }
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { FileInputStream(zip) }
    }

    @After
    fun done() {
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** A file picked on the old phone (only its name and size: its bytes come from [receipt]). */
    class Picked : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor =
            MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any>("receipt.txt", RECEIPT.size.toLong())) }
        override fun getType(uri: Uri) = "text/plain"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    /**
     * A local profile, downloaded as a backup on the old phone: its recovery key. [withFile]: an
     * Inbox task with an attachment, which the backup carries.
     */
    private fun oldPhoneBackup(withFile: Boolean = false): String {
        val old = AppViewModel(app).also { store.put("old", it) }
        until("signed out") { old.states.value.phase == Phase.SignedOut }
        old.getStarted()
        until("its Inbox") { old.states.value.phase == Phase.Ready && old.states.value.inboxId != null }
        if (withFile) {
            Robolectric.buildContentProvider(Picked::class.java).create(PICKED)
            val receipt = Uri.parse("content://$PICKED/receipt")
            shadowOf(app.contentResolver).registerInputStreamSupplier(receipt) { RECEIPT.inputStream() }
            until("the task added") { old.addTask("Return the jacket", inbox = true) }
            until("its id") { old.addEnds.newest != null }
            var attached: Boolean? = null
            CoroutineScope(Dispatchers.Main.immediate).launch { attached = old.files.ended.first().outcome == "attached" }
            old.attachments.attach(old.addEnds.newest!!, listOf(receipt), System.currentTimeMillis())
            until("attached") { attached != null }
            assertTrue(attached!!)
        }
        old.localRecoveryKey(KeyFor.Download)
        until("the key shown") { old.states.value.accountSettings.recovery.key != null }
        val key = old.states.value.accountSettings.recovery.key!!.value
        old.saveRecoveryKey(key)
        until("the key kept") { old.states.value.backup.recoveryKnown == true }
        old.downloadBackup(uri)
        until("the download") { old.states.value.backup.done != null || old.states.value.backup.failed }
        assertFalse(old.states.value.backup.failed)
        store.clear()
        shadowOf(Looper.getMainLooper()).idle()
        Tips.detach()
        Guide.detach()
        // A new phone: nothing of the app's on it.
        app.filesDir.deleteRecursively()
        app.noBackupFilesDir.deleteRecursively()
        File(app.dataDir, "databases").deleteRecursively()
        for (f in File(app.dataDir, "shared_prefs").list().orEmpty()) app.getSharedPreferences(f.removeSuffix(".xml"), 0).edit().clear().commit()
        return key
    }

    /** The new phone's start screen, where [ways] are what its server offers, with the backup picked. */
    private fun newPhone(ways: StartWays): AppViewModel {
        val vm = AppViewModel(app).also { store.put("new", it) }
        until("signed out there") { vm.states.value.phase == Phase.SignedOut }
        vm.askStartWays("https://example.org") { ways }
        until("its ways") { vm.states.value.startWays == ways }
        vm.restoreOpen(merge = false)
        vm.restorePicked(uri)
        until("the file read") { vm.states.value.restore.picked }
        return vm
    }

    // @feature:backup.restore
    @Test
    fun aRestoreWhereSyncIsSoldOffersStartSyncingIntoANewAccount() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup()
        val vm = newPhone(StartWays.SyncAndLogIn)
        vm.restoreRun(key)
        until("the profile open") { vm.states.value.phase == Phase.Ready && !vm.states.value.restore.busy }
        assertTrue(vm.states.value.session!!.local)
        until("offered") { showsRestoreSyncOffer(vm.states.value) }

        // Start syncing: the offer goes, and the restored profile leaves its store for the new
        // account's sign-up, kept on this phone until an account has it.
        vm.restoreSyncOfferView.onStart()
        assertFalse(vm.states.value.restoreSyncOffer)
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        assertFalse(showsRestoreSyncOffer(vm.states.value))
    }

    // @feature:backup.restore
    @Test
    fun itsCloseLeavesTheProfileAsItIs() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup()
        val vm = newPhone(StartWays.SyncAndLogIn)
        vm.restoreRun(key)
        until("offered") { showsRestoreSyncOffer(vm.states.value) }
        vm.restoreSyncOfferView.onClose()
        assertFalse(showsRestoreSyncOffer(vm.states.value))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertTrue(vm.states.value.session!!.local)
        assertFalse(vm.states.value.localMoving)
    }

    // @feature:backup.restore
    @Test
    fun whereSyncIsntSoldNothingIsOffered() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup()
        val vm = newPhone(StartWays.LogInOrSignUp)
        vm.restoreRun(key)
        until("the profile open") { vm.states.value.phase == Phase.Ready && !vm.states.value.restore.busy }
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(vm.states.value.restoreSyncOffer)
    }

    /**
     * With an attachment, the offer waits for it, as the web's does (after records and files):
     * Start syncing refuses while a restore's files go in (LocalMove, `restoring`), so an offer
     * shown before then was a button that failed.
     */
    // @feature:backup.restore
    @Test
    fun withAttachmentsItsOfferedOnceTheyreIn() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup(withFile = true)
        val vm = newPhone(StartWays.SyncAndLogIn)
        val restoring = AppViewModel::class.java.getDeclaredField("restoringFiles").apply { isAccessible = true }
        vm.restoreRun(key)
        var filesWent = false
        val end = System.currentTimeMillis() + 20_000
        while (!showsRestoreSyncOffer(vm.states.value)) {
            check(System.currentTimeMillis() < end) { "never: offered" }
            if (restoring.getBoolean(vm)) filesWent = true
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertFalse("offered while its attachments were still going in", restoring.getBoolean(vm))
        assertTrue("its attachment was restored", filesWent)
        assertEquals(0, restoreBanner(vm.restoreSyncOfferView, vm.states.value)!!.filesFailed)

        // And its Start syncing works: the profile moves out, nothing refused.
        vm.restoreSyncOfferView.onStart()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
    }

    /**
     * The backup's attachments, damaged: a byte of each flipped in place, so the zip still reads
     * and its records come back, but the restore can't take them out (BackupZip's crc check).
     */
    private fun damageAttachments() {
        val names = java.util.zip.ZipFile(zip).use { z -> z.entries().toList().map { it.name }.filter { it.startsWith("files/") } }
        assertEquals(1, names.size)
        val bytes = zip.readBytes()
        for (name in names) {
            // The local header's name (the first time it's there: the directory is at the end), its data after it.
            val at = String(bytes, Charsets.ISO_8859_1).indexOf(name)
            val header = at - 30
            val extra = (bytes[header + 28].toInt() and 0xFF) or ((bytes[header + 29].toInt() and 0xFF) shl 8)
            val data = at + name.length + extra
            bytes[data] = (bytes[data].toInt() xor 0xFF).toByte()
        }
        zip.writeBytes(bytes)
    }

    /**
     * An attachment that couldn't be restored is said with the offer (8jkamiaw): "Your tasks are
     * back" alone would have someone sync and drop the backup with its files lost unaware.
     */
    // @feature:backup.restore
    @Test
    fun anAttachmentThatCouldntBeRestoredIsSaidWithTheOffer() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup(withFile = true)
        damageAttachments()
        val vm = newPhone(StartWays.SyncAndLogIn)
        vm.restoreRun(key)
        until("offered") { showsRestoreSyncOffer(vm.states.value) }
        assertEquals(1, vm.states.value.restoreFilesFailed)
        val banner = restoreBanner(vm.restoreSyncOfferView, vm.states.value)!!
        assertTrue(banner.offer)
        assertEquals(1, banner.filesFailed)
        // Its × puts both away.
        banner.onClose()
        assertNull(restoreBanner(vm.restoreSyncOfferView, vm.states.value))
    }

    /** Where sync isn't sold, nothing is offered, but what couldn't be restored is still said. */
    // @feature:backup.restore
    @Test
    fun whereSyncIsntSoldTheAttachmentsThatCouldntBeRestoredAreSaidAlone() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup(withFile = true)
        damageAttachments()
        val vm = newPhone(StartWays.LogInOrSignUp)
        vm.restoreRun(key)
        until("said") { restoreBanner(vm.restoreSyncOfferView, vm.states.value) != null }
        val banner = restoreBanner(vm.restoreSyncOfferView, vm.states.value)!!
        assertFalse(banner.offer)
        assertEquals(1, banner.filesFailed)
        assertFalse(vm.states.value.restoreSyncOffer)
    }

    /** A wrong key: nothing is set up, nothing offered, and the backup can be tried again with the right one. */
    // @feature:backup.restore
    @Test
    fun aWrongKeyKeepsNothingAndOffersNothing() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val key = oldPhoneBackup()
        val vm = newPhone(StartWays.SyncAndLogIn)
        vm.restoreRun("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH")
        until("refused") { !vm.states.value.restore.busy && vm.states.value.restore.error != null }
        assertEquals(Phase.SignedOut, vm.states.value.phase)
        assertNull(vm.states.value.session)
        assertFalse(vm.states.value.restoreSyncOffer)
        // The right one, again: in, and offered.
        vm.restoreRun(key)
        until("offered") { showsRestoreSyncOffer(vm.states.value) }
        assertNotNull(vm.states.value.session)
    }

    private companion object {
        const val PICKED = "com.ensydo.test.picked"
        val RECEIPT = "One jacket, returned.".toByteArray()
    }
}
