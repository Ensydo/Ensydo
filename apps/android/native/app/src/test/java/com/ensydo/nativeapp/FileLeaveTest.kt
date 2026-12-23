package com.ensydo.nativeapp

import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The leave to read picked files is given back when no kept draft needs it; a picked folder's stays. */
@RunWith(RobolectricTestRunner::class)
class FileLeaveTest {
    private val resolver = ApplicationProvider.getApplicationContext<android.app.Application>().contentResolver
    private val folder = Uri.parse("content://com.android.externalstorage.documents/tree/primary%3ABackups")
    private val file = Uri.parse("content://docs/offer")

    // @feature:backup.auto-folder
    @Test
    fun theBackupFolderKeepsItsLeaveWhenPickedFilesAreGivenBack() {
        resolver.takePersistableUriPermission(folder, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        val leave = FileLeave(resolver)
        leave.keep(file)
        // What KeptDrafts.load and sign-out give back: everything held that no draft needs.
        assertEquals(setOf(file), leave.held())
        leave.release(leave.held())
        val still = resolver.persistedUriPermissions.single()
        assertEquals(folder, still.uri)
        assertTrue(still.isReadPermission && still.isWritePermission)
    }
}
