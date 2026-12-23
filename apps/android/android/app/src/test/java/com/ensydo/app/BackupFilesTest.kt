package com.ensydo.app

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import java.io.File
import java.io.FileNotFoundException
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/** The folder's old backups (yxQN6s9Q): only the ones this installation wrote are ever deleted. */
@RunWith(RobolectricTestRunner::class)
class BackupFilesTest : AppTest() {

    private val tree = DocumentsContract.buildTreeDocumentUri(AUTHORITY, "root")
    private val dir get() = FakeFolder.dir

    @Before
    fun setUpFolder() {
        FakeFolder.dir = File(c.cacheDir, "folder-${System.nanoTime()}").apply { mkdirs() }
        FakeFolder.stuck = false
        Robolectric.setupContentProvider(FakeFolder::class.java, AUTHORITY)
    }

    private fun name(day: Int) = "ensydo-backup-2026-12-$day-0800.zip"

    /** One run as backup.ts and the plugin do it: a new file, then the old ones but [keep] go. */
    private fun backup(day: Int, vararg keep: Int, owner: String = "ada") {
        val id = DocumentsContract.getDocumentId(BackupFiles.create(c, tree, owner, name(day))!!)
        BackupFiles.prune(c, tree, owner, id, keep.map(::name).toSet())
    }

    private fun others(vararg days: Int) = days.forEach { File(dir, name(it)).writeText("another phone's") }

    private fun assertLeft(vararg days: Int) = assertEquals(days.map(::name), dir.list()!!.sorted())

    @Test
    fun keepsItsOwnLastTwo() {
        backup(10)
        backup(11, 10)
        backup(12, 11)
        backup(13, 12)
        assertLeft(12, 13)
        assertEquals(setOf(name(12), name(13)), BackupFiles.made(c, "ada"))
    }

    @Test
    fun aFirstBackupLeavesTheOnesAlreadyThere() {
        // A reinstall, a second phone, or an update from a version without the list.
        others(10, 11)
        backup(20)
        backup(21, 20)
        backup(22, 21)
        assertLeft(10, 11, 21, 22)
    }

    @Test
    fun anUpdatesFilesFromBeforeTheListStay() {
        others(10, 11)
        // backup.ts still knows the newest of them.
        backup(20, 11)
        backup(21, 20)
        backup(22, 21)
        assertLeft(10, 11, 21, 22)
    }

    @Test
    fun oneCutOffHalfWayGoesWithTheNextRun() {
        backup(10)
        BackupFiles.create(c, tree, "ada", name(11))
        backup(12, 10)
        assertLeft(10, 12)
    }

    @Test
    fun oneThatCouldNotBeDeletedGoesLater() {
        backup(10)
        backup(11, 10)
        FakeFolder.stuck = true
        backup(12, 11)
        assertLeft(10, 11, 12)
        FakeFolder.stuck = false
        backup(13, 12)
        assertLeft(12, 13)
    }

    @Test
    fun theNextAccountLeavesTheOnesBefore() {
        // However the switch went: a logout, a session ended elsewhere, from a local profile.
        backup(10)
        backup(11, 10)
        backup(20, 11, owner = "ben")
        backup(21, 20, owner = "ben")
        backup(22, 21, owner = "ben")
        assertLeft(10, 11, 21, 22)
    }

    @Test
    fun anAccountThatComesBackTidiesUpOnceItHasTwoNewOnes() {
        backup(10)
        backup(11, 10)
        backup(20, 11, owner = "ben")
        // The one before was another account's: with it kept, the new one would be their only one.
        backup(21, 20)
        assertLeft(10, 11, 20, 21)
        backup(22, 21)
        assertLeft(20, 21, 22)
    }

    @Test
    fun anotherFolderEmptiesTheLists() {
        backup(10)
        backup(11, 10, owner = "ben")
        BackupFiles.disown(c)
        assertEquals(emptySet<String>(), BackupFiles.made(c, "ada") + BackupFiles.made(c, "ben"))
    }

    /** A folder of the Storage Access Framework, a file's name being its document ID. */
    class FakeFolder : ContentProvider() {
        override fun onCreate() = true

        override fun query(uri: Uri, projection: Array<String>?, s: String?, a: Array<String>?, o: String?): Cursor =
            MatrixCursor(projection!!).apply {
                for (n in dir.list()!!) addRow(projection.map { n })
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
                    if (stuck) throw IllegalStateException("can't delete now")
                    File(dir, DocumentsContract.getDocumentId(uri)).delete()
                    Bundle()
                }
                else -> null
            }
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor = throw FileNotFoundException()
        override fun getType(uri: Uri) = "application/zip"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, s: String?, a: Array<String>?) = 0

        companion object {
            lateinit var dir: File
            var stuck = false
        }
    }

    private companion object {
        const val AUTHORITY = "com.ensydo.test.folder"
    }
}
