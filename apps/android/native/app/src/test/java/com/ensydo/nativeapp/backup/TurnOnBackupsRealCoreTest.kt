package com.ensydo.nativeapp.backup

import android.app.Application
import android.content.SharedPreferences
import android.net.Uri
import android.os.Looper
import android.provider.DocumentsContract
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock

/**
 * Get started's Turn on backups in a local profile, on the real core (`-PrustLib`, skipped without
 * it): the folder, then its recovery key, and only then a backup; backing out at the key leaves no
 * folder behind.
 */
// @feature:backup.local-setup
// @feature:backup.auto-folder
@RunWith(RobolectricTestRunner::class)
@Config(application = TurnOnBackupsRealCoreTest.SlowForget::class)
class TurnOnBackupsRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val tree = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root")
    private val store = ViewModelStore()
    private val files get() = BackupFolderWriteTest.FakeFolder.dir.list()!!.toList()

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        BackupFolderWriteTest.FakeFolder.dir = File(app.cacheDir, "folder-${System.nanoTime()}").apply { mkdirs() }
        Robolectric.setupContentProvider(BackupFolderWriteTest.FakeFolder::class.java, AUTHORITY)
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
    }

    @After
    fun done() {
        store.clear()
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
        SlowForget.hold = null
        SlowForget.looked = false
        SlowForget.held = false
    }

    /** The backups' state, for a step that never came. */
    private var seen: () -> String = { "" }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what (${seen()})" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    @Test
    fun theFolderThenTheKeyThenTheFirstBackup() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        fun ui() = vm.states.value
        seen = { ui().backup.toString() }
        until("signed out") { ui().phase == Phase.SignedOut }
        vm.getStarted()
        until("known that they're off") { vm.backupsOn.value == false }

        vm.turnOnBackups()
        assertEquals(Route.SettingsPage("data"), vm.nav.stack.value.last())
        assertTrue(ui().backup.askFolder)
        vm.backupFolderAsked()
        vm.backupFolderChosen(tree)
        until("the key shown") { ui().accountSettings.recovery.key != null }
        assertEquals(KeyFor.Folder, ui().backup.keyFor)
        assertEquals("no backup before its key", emptyList<String>(), files)
        assertEquals(false, vm.backupsOn.value)

        // Backed out at the key: no folder is left that nothing goes to.
        vm.recoveryKeyClosed()
        assertNull(ui().backup.folder)
        until("the folder forgotten") { BackupFolder.folder(app, ui().session!!.userId) == null }

        vm.backupFolderChosen(tree)
        until("the key shown again") { ui().accountSettings.recovery.key != null }
        // A key made earlier and never saved: this one, saved, ends that Settings asks (434VYjvr).
        val me = ui().session!!.userId
        vm.recoveryUnsaved.shows(me)
        vm.saveRecoveryKey(ui().accountSettings.recovery.key!!.value)
        until("backups on") { vm.backupsOn.value == true }
        assertFalse(app.getSharedPreferences("ensydo", android.content.Context.MODE_PRIVATE).getBoolean(com.ensydo.nativeapp.ui.account.RecoveryUnsaved.KEY + me, true))
        until("the first backup") { !ui().backup.running && ui().backup.last != null }
        // The job that kept the app going ends with it, and a quick one says nothing.
        assertNull(BackupHold.run)
        until("its job over") { WorkManager.getInstance(app).getWorkInfosForUniqueWork(BackupHold.NAME).get().let { it.isNotEmpty() && it.all { w -> w.state.isFinished } } }
        assertEquals(emptyList<String>(), app.getSystemService(android.app.NotificationManager::class.java).activeNotifications.mapNotNull { it.tag }.filter { it.startsWith("backup") })
        assertFalse(ui().backup.failed)
        assertEquals(1, files.size)

        // On already: another folder needs no key.
        val other = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "other")
        vm.backupFolderChosen(other)
        until("the second folder's backup") { ui().backup.folder?.uri == other.toString() && !ui().backup.running && ui().backup.last != null }
        assertFalse(ui().backup.failed)
        assertNull(ui().backup.keyFor)
    }

    /** A local profile with its recovery key noted, and a picked file whose first piece runs [onWrite], and its end [onClose]. */
    private fun downloading(uri: Uri, onClose: () -> Unit = {}, onWrite: () -> Unit): AppViewModel {
        val zip = File(app.cacheDir, "download-${System.nanoTime()}.zip")
        shadowOf(app.contentResolver).registerOutputStreamSupplier(uri) {
            object : FileOutputStream(zip) {
                override fun write(b: ByteArray, off: Int, len: Int) {
                    onWrite()
                    super.write(b, off, len)
                }

                override fun close() {
                    onClose()
                    super.close()
                }
            }
        }
        val vm = AppViewModel(app).also { store.put("app", it) }
        seen = { vm.states.value.backup.toString() }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("known that they're off") { vm.backupsOn.value == false }
        vm.localRecoveryKey(KeyFor.Download)
        until("the key shown") { vm.states.value.accountSettings.recovery.key != null }
        vm.saveRecoveryKey(vm.states.value.accountSettings.recovery.key!!.value)
        until("the key kept") { vm.states.value.backup.recoveryKnown == true }
        return vm
    }

    // SOqbKiwX
    // @feature:backup.download
    @Test
    fun aLongDownloadShowsHowFarItIsUntilItsSaved() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val uri = Uri.parse("content://$AUTHORITY/long.zip")
        // A long save leaves the main thread the time to show it. This small file is saved in a few
        // milliseconds, which a busy machine's main thread can miss as a whole, so its end waits.
        val shown = CountDownLatch(1)
        val vm = downloading(uri, onClose = { shown.await(10, TimeUnit.SECONDS) }) { ShadowSystemClock.advanceBy(BackupHold.STEP_MS, TimeUnit.MILLISECONDS) }
        val bars = mutableListOf<BackupProgress>()
        val watch = CoroutineScope(Dispatchers.Unconfined).launch {
            vm.states.collect { s ->
                s.backup.progress?.let {
                    bars += it
                    shown.countDown()
                }
            }
        }
        vm.downloadBackup(uri)
        until("the download") { vm.states.value.backup.done != null || vm.states.value.backup.failed }
        watch.cancel()
        val size = vm.states.value.backup.done!!
        assertEquals("the copy to the picked file is part of it", BackupProgress(size, size), bars.lastOrNull())
        assertNull(vm.states.value.backup.progress)
    }

    // @feature:backup.download
    @Test
    fun aFileBeingWrittenIsHeldToItsEndAlsoWhenTheScreensClose() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val uri = Uri.parse("content://$AUTHORITY/held.zip")
        val writing = CountDownLatch(1)
        val go = CountDownLatch(1)
        val vm = downloading(uri) {
            writing.countDown()
            go.await(20, TimeUnit.SECONDS)
        }
        vm.downloadBackup(uri)
        until("being written") { writing.count == 0L }
        store.clear()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("still held", BackupHold.run != null)
        go.countDown()
        until("over") { BackupHold.run == null }
    }

    // @feature:backup.restore
    @Test
    fun aProfileRestoredOnANewPhoneIsAskedToTurnBackupsOnAgain() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val zip = File(app.cacheDir, "phone-${System.nanoTime()}.zip")
        val uri = Uri.parse("content://$AUTHORITY/phone.zip")
        shadowOf(app.contentResolver).registerOutputStreamSupplier(uri) { FileOutputStream(zip) }
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { FileInputStream(zip) }
        val old = AppViewModel(app).also { store.put("old", it) }
        until("signed out") { old.states.value.phase == Phase.SignedOut }
        old.getStarted()
        until("known that they're off") { old.backupsOn.value == false }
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
        val vm = AppViewModel(app).also { store.put("new", it) }
        until("signed out there") { vm.states.value.phase == Phase.SignedOut }
        vm.restoreOpen(merge = false)
        vm.restorePicked(uri)
        until("the file read") { vm.states.value.restore.picked }
        vm.restoreRun(key)
        until("the profile open") { vm.states.value.phase == Phase.Ready }
        // Known without a visit to Settings: Get started waits for it.
        until("known that they're off here") { vm.backupsOn.value == false }
        assertTrue(app.getSharedPreferences("ensydo-start", 0).contains("local-since"))
    }

    // MN4fQo8M: the folder shown but not kept, so no backup was ever made.
    @Test
    fun aFolderPickedWhileTheLastOneIsForgottenIsKept() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        fun ui() = vm.states.value
        seen = { ui().backup.toString() }
        until("signed out") { ui().phase == Phase.SignedOut }
        vm.getStarted()
        until("known that they're off") { vm.backupsOn.value == false }
        vm.backupFolderChosen(tree)
        until("the key shown") { ui().accountSettings.recovery.key != null }

        val hold = CountDownLatch(1)
        SlowForget.hold = hold
        vm.recoveryKeyClosed()
        until("being forgotten") { SlowForget.held }
        vm.backupFolderChosen(tree)
        // The pick waits for it; before, it overtook it here and was forgotten with the last one.
        val end = System.currentTimeMillis() + 500
        while (System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertNull("picked before the last one was forgotten", ui().backup.folder)
        hold.countDown()
        until("the key shown again") { ui().accountSettings.recovery.key != null }
        vm.saveRecoveryKey(ui().accountSettings.recovery.key!!.value)
        until("the first backup") { !ui().backup.running && ui().backup.last != null }
        assertFalse(ui().backup.failed)
        assertEquals(tree.toString(), BackupFolder.folder(app, ui().session!!.userId)?.uri)
        until("the daily job set") {
            WorkManager.getInstance(app).getWorkInfosForUniqueWork(BackupWork.NAME).get().any { !it.state.isFinished }
        }
    }

    @Test
    fun aFolderPickedJustBeforeEverythingIsDeletedIsNotKept() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        fun ui() = vm.states.value
        seen = { ui().backup.toString() }
        until("signed out") { ui().phase == Phase.SignedOut }
        vm.getStarted()
        until("known that they're off") { vm.backupsOn.value == false }
        vm.backupFolderChosen(tree)
        until("the key shown") { ui().accountSettings.recovery.key != null }

        // The second pick waits for the first one's forgetting, and the profile goes meanwhile.
        val hold = CountDownLatch(1)
        SlowForget.hold = hold
        vm.recoveryKeyClosed()
        until("being forgotten") { SlowForget.held }
        vm.backupFolderChosen(tree)
        val gone = vm.forgetHere(local = true)
        hold.countDown()
        until("gone") { gone.isCompleted && !ui().signingIn }
        val end = System.currentTimeMillis() + 500
        while (System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertNull(ui().backup.folder)
        assertNull(app.getSharedPreferences(BackupFolder.prefsName(app.packageName), 0).getString("tree", null))
        assertEquals(emptyList<Any>(), app.contentResolver.persistedUriPermissions)
        assertTrue(WorkManager.getInstance(app).getWorkInfosForUniqueWork(BackupWork.NAME).get().all { it.state.isFinished })
    }

    @Test
    fun aFolderPickedWhileABackupIsMadeGetsItsOwn() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        fun ui() = vm.states.value
        seen = { ui().backup.toString() }
        until("signed out") { ui().phase == Phase.SignedOut }
        vm.getStarted()
        until("known that they're off") { vm.backupsOn.value == false }
        vm.backupFolderChosen(tree)
        until("the key shown") { ui().accountSettings.recovery.key != null }
        vm.saveRecoveryKey(ui().accountSettings.recovery.key!!.value)
        until("the first backup") { !ui().backup.running && ui().backup.last != null }
        assertEquals(1, files.size)

        vm.backupNow()
        assertTrue(ui().backup.running)
        val other = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "other")
        vm.backupFolderChosen(other)
        until("the other folder's backup") { ui().backup.folder?.uri == other.toString() && !ui().backup.running && ui().backup.last != null }
        assertFalse(ui().backup.failed)
        val owner = ui().session!!.userId
        assertEquals("only its own is noted", 1, BackupFolder.made(app, owner).size)
        assertEquals(1, BackupFolder.last(app, owner)!!.ids.size)
    }

    /** The app, whose folder's forgetting can be held half-way: its permission let go, what was kept of it still there. */
    class SlowForget : Application() {
        override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
            val h = hold
            if (h != null && name == BackupFolder.prefsName(packageName) && Throwable().stackTrace.any { it.className == BackupFolder::class.java.name && it.methodName == "forget" }) {
                // The first look is for the permission it lets go.
                if (looked) {
                    held = true
                    h.await(10, TimeUnit.SECONDS)
                }
                looked = true
            }
            return super.getSharedPreferences(name, mode)
        }

        companion object {
            @Volatile var hold: CountDownLatch? = null

            @Volatile var looked = false

            @Volatile var held = false
        }
    }

    private companion object {
        const val AUTHORITY = "com.ensydo.test.folder"
    }
}
