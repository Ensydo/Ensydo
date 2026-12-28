package com.ensydo.nativeapp.backup

import android.app.Application
import android.app.NotificationManager
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.reminders.NoticeGroup
import java.io.File
import java.io.FileOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * The folder's daily backups against a documents provider (fYlVvK8D): only this install's own,
 * of the same account or profile, are ever deleted.
 */
// @feature:backup.auto-folder
@RunWith(RobolectricTestRunner::class)
class BackupFolderWriteTest {
    private val c: Application = ApplicationProvider.getApplicationContext()
    private val tree = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root")
    private val dir get() = FakeFolder.dir

    @Before
    fun setUpFolder() {
        FakeFolder.dir = File(c.cacheDir, "folder-${System.nanoTime()}").apply { mkdirs() }
        Robolectric.setupContentProvider(FakeFolder::class.java, AUTHORITY)
        c.getSharedPreferences("backup", 0).edit().clear().commit()
    }

    private fun name(day: Int) = "ensydo-backup-2026-12-$day-0800.zip"

    /**
     * One backup of [owner] named for [day]; [unfetched]: attachments the core had no copy of (null: left out), [missing]: ones gone
     * before they were zipped, [skipped]: records it couldn't read. Null when none was written.
     */
    private fun backup(day: Int, owner: String = "ada", unfetched: Int? = 0, missing: Int = 0, skipped: Int = 0): BackupZip.Written? {
        val doc = DocumentsContract.buildDocumentUriUsingTree(tree, name(day))
        // The new file's bytes go to the fake folder's file of the same name.
        shadowOf(c.contentResolver).registerOutputStreamSupplier(doc) { FileOutputStream(File(dir, name(day))) }
        return BackupFolder.write(c, owner, name(day), skipped, unfetched) { out ->
            out.write(byteArrayOf(1, 2, 3))
            BackupZip.Written(3, 0, missing)
        }
    }

    private fun others(vararg days: Int) = days.forEach { File(dir, name(it)).writeText("another phone's") }

    private fun assertLeft(vararg days: Int) = assertEquals(days.map(::name), dir.list()!!.sorted())

    /** The folder lost its permission, as on a new phone the app's prefs were copied to. */
    private fun permissionGone() = c.contentResolver.releasePersistableUriPermission(
        tree,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
    )

    // MN4fQo8M: the new folder's Settings showed the other folder's backup, and none was due for a day.
    @Test
    fun aBackupThatEndsAfterTheFolderWasChangedIsNotTheNewOnes() {
        val other = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "other")
        BackupFolder.chosen(c, tree, "ada")
        shadowOf(c.contentResolver).registerOutputStreamSupplier(DocumentsContract.buildDocumentUriUsingTree(tree, name(10))) { FileOutputStream(File(dir, name(10))) }
        BackupFolder.write(c, "ada", name(10), skipped = 0, unfetched = 0) { out ->
            out.write(1)
            BackupFolder.chosen(c, other, "ada")
            BackupZip.Written(1, 0, 0)
        }
        assertLeft(10)
        assertNull(BackupFolder.last(c, "ada"))
        assertEquals(emptyList<Any>(), BackupFolder.made(c, "ada"))
        assertTrue(BackupFolder.due(c, "ada"))
    }

    @Test
    fun keepsItsOwnLastTwo() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        backup(12)
        backup(13)
        assertLeft(12, 13)
        assertEquals(listOf(name(13), name(12)), BackupFolder.last(c, "ada")!!.ids)
    }

    @Test
    fun someoneElsesBackupsInTheFolderStay() {
        // A reinstall's, a second phone's, a download saved there.
        others(30, 31)
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        backup(12)
        assertLeft(11, 12, 30, 31)
    }

    @Test
    fun theNewestCompleteOneStaysWhileNewerOnesMissSomething() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11, missing = 1)
        backup(12, missing = 2)
        backup(13, missing = 1)
        assertLeft(10, 12, 13)
        // A complete one again: the older complete one goes.
        backup(14)
        assertLeft(13, 14)
    }

    // zrVb0iBW: attachments that couldn't be fetched weren't counted, and the last backup with all of them went.
    @Test
    fun theOneWithEveryAttachmentStaysWhileNewerOnesCouldNotFetchThem() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11, unfetched = 2)
        backup(12, unfetched = 2, missing = 1)
        backup(13, unfetched = 2)
        assertLeft(10, 12, 13)
        assertEquals(2, BackupFolder.last(c, "ada")!!.missing)
        backup(14)
        assertLeft(13, 14)
        assertEquals(0, BackupFolder.last(c, "ada")!!.missing)
    }

    // zrVb0iBW: with attachments switched off, two days later no backup had any.
    @Test
    fun theNewestOneWithAttachmentsStaysWhileTheyAreSwitchedOff() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        backup(12, unfetched = null)
        backup(13, unfetched = null)
        backup(14, unfetched = null)
        assertLeft(11, 13, 14)
        // Switched on again: a complete one with them takes its place.
        backup(15)
        assertLeft(14, 15)
    }

    // zrVb0iBW: the version before noted one whose attachments it couldn't fetch as complete too.
    @Test
    fun whatAnOlderVersionCalledCompleteStaysUntilOneSurelyIs() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        // As that version wrote them.
        val prefs = c.getSharedPreferences(BackupFolder.prefsName(c.packageName), 0)
        val (key, noted) = prefs.all.entries.single { it.key.startsWith("made:") }.toPair()
        prefs.edit().putString(key, noted.toString().replace(",\"files\":true", "")).commit()
        assertEquals(listOf(false, false), BackupFolder.made(c, "ada").map { it.sure })
        backup(12, unfetched = 2)
        backup(13, unfetched = 2)
        assertLeft(10, 11, 12, 13)
        backup(14)
        assertLeft(13, 14)
    }

    @Test
    fun aFailedWriteLeavesNoFileAndDeletesNothing() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        val doc = DocumentsContract.buildDocumentUriUsingTree(tree, name(12))
        shadowOf(c.contentResolver).registerOutputStreamSupplier(doc) { FileOutputStream(File(dir, name(12))) }
        assertNull(BackupFolder.write(c, "ada", name(12), skipped = 0, unfetched = 0) { throw java.io.IOException("disk full") })
        assertLeft(10, 11)
        assertEquals(listOf(name(10), name(11)), BackupFolder.made(c, "ada").map { it.id })
    }

    @Test
    fun anotherAccountSeesNoFolderAndLeavesTheBackupsBefore() {
        // However the switch went without a log-out: a session the server ended, a restored profile.
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        assertNull(BackupFolder.folder(c, "ben"))
        assertEquals(false, BackupFolder.due(c, "ben"))
        assertNull(backup(20, owner = "ben"))
        assertLeft(10, 11)
        // Once it picks the same folder, only its own go.
        BackupFolder.chosen(c, tree, "ben")
        assertNull(BackupFolder.last(c, "ben"))
        backup(20, owner = "ben")
        backup(21, owner = "ben")
        backup(22, owner = "ben")
        assertLeft(10, 11, 21, 22)
    }

    @Test
    fun theSameFolderWithoutItsPermissionForgetsTheBackupsItNamed() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        permissionGone()
        assertNull(BackupFolder.folder(c, "ada"))
        // Picked again: the list was another phone's.
        BackupFolder.chosen(c, tree, "ada")
        assertEquals(emptyList<BackupFolder.Made>(), BackupFolder.made(c, "ada"))
        backup(20)
        backup(21)
        backup(22)
        assertLeft(10, 11, 21, 22)
    }

    @Test
    fun theSameFolderPickedAgainWithItsPermissionKeepsTheList() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        backup(11)
        BackupFolder.chosen(c, tree, "ada")
        backup(12)
        assertLeft(11, 12)
    }

    @Test
    fun aDeletedFolderIsLostAndSaidOnceUntilOneIsPickedAgain() {
        BackupFolder.chosen(c, tree, "ada")
        backup(10)
        assertNull(BackupFolder.lost(c, "ada"))
        dir.deleteRecursively()
        assertNotNull(BackupFolder.lost(c, "ada"))
        // Another profile's folder isn't its to tell about.
        assertNull(BackupFolder.lost(c, "bob"))
        val nm = shadowOf(c.getSystemService(NotificationManager::class.java))
        BackupNotice.lost(c, "Backups")
        assertEquals(1, nm.allNotifications.filterNot(NoticeGroup::isSummary).size)
        c.getSystemService(NotificationManager::class.java).cancelAll()
        BackupNotice.lost(c, "Backups")
        assertEquals("told once", 0, nm.allNotifications.size)
        // Back by itself (a short outage): a later loss is told again.
        dir.mkdirs()
        assertNull(BackupFolder.lost(c, "ada"))
        BackupFolder.backAgain(c)
        dir.deleteRecursively()
        BackupNotice.lost(c, "Backups")
        assertEquals("told again", 1, nm.allNotifications.filterNot(NoticeGroup::isSummary).size)
        // Picked again: there, and a later loss is told again.
        dir.mkdirs()
        BackupFolder.chosen(c, tree, "ada")
        assertNull(BackupFolder.lost(c, "ada"))
        assertFalse(BackupFolder.toldLost(c))
    }

    @Test
    fun aFolderWhoseAccessWasTakenAwayIsLost() {
        BackupFolder.chosen(c, tree, "ada")
        permissionGone()
        assertNotNull(BackupFolder.lost(c, "ada"))
        // Stop backing up: nothing to tell.
        BackupFolder.forget(c)
        assertNull(BackupFolder.lost(c, "ada"))
    }

    /** A folder of the Storage Access Framework, a file's name being its document ID. */
    class FakeFolder : ContentProvider() {
        override fun onCreate() = true

        /** A folder's children, or the folder itself (one row; a deleted one throws, as providers do). */
        override fun query(uri: Uri, projection: Array<String>?, s: String?, a: Array<String>?, o: String?): Cursor =
            MatrixCursor(projection!!).apply {
                if (uri.lastPathSegment == "children") {
                    for (n in dir.list()!!) addRow(projection.map { n })
                } else {
                    check(dir.isDirectory) { "no such folder" }
                    addRow(projection.map { dir.name })
                }
            }

        override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
            @Suppress("DEPRECATION") val uri = extras!!.getParcelable<Uri>("uri")!!
            return when (method) {
                "android:createDocument" -> {
                    val name = extras.getString(DocumentsContract.Document.COLUMN_DISPLAY_NAME)!!
                    File(dir, name).createNewFile()
                    Bundle().apply { putParcelable("uri", DocumentsContract.buildDocumentUriUsingTree(uri, name)) }
                }
                "android:deleteDocument" -> {
                    File(dir, DocumentsContract.getDocumentId(uri)).delete()
                    Bundle()
                }
                else -> null
            }
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
            ParcelFileDescriptor.open(File(dir, DocumentsContract.getDocumentId(uri)), ParcelFileDescriptor.parseMode(mode))

        override fun getType(uri: Uri) = "application/zip"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, s: String?, a: Array<String>?) = 0

        companion object {
            lateinit var dir: File
        }
    }

    private companion object {
        const val AUTHORITY = "com.ensydo.test.folder"
    }
}
