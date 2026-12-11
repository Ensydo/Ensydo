package com.ensydo.app

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** v5HB8aXi: the removed live updater's files go; the app's own stay. */
@RunWith(RobolectricTestRunner::class)
class OldLiveUpdatesTest : AppTest() {

    @Test
    fun removesTheUpdatersFilesOnly() {
        val bundle = File(c.filesDir, "versions/abc").apply { mkdirs() }
        File(bundle, "index.html").writeText("old")
        val download = File(c.cacheDir, "capgo_downloads").apply { mkdirs() }
        File(download, "part").writeText("x")
        File(c.filesDir, "update_abc.dat").writeText("x")
        File(c.filesDir, "temp_abc.tmp").writeText("x")
        val ours = File(c.filesDir, "native").apply { mkdirs() }
        File(ours, "queue.json").writeText("[]")
        File(c.filesDir, "update_notes.txt").writeText("kept")
        c.getSharedPreferences("capgo_device_id", android.content.Context.MODE_PRIVATE).edit()
            .putString("id", "x").commit()

        OldLiveUpdates.clear(c)

        assertFalse(File(c.filesDir, "versions").exists())
        assertFalse(download.exists())
        assertFalse(File(c.filesDir, "update_abc.dat").exists())
        assertFalse(File(c.filesDir, "temp_abc.tmp").exists())
        assertEquals("[]", File(ours, "queue.json").readText())
        assertTrue(File(c.filesDir, "update_notes.txt").exists())
        assertFalse(c.getSharedPreferences("capgo_device_id", android.content.Context.MODE_PRIVATE).contains("id"))
        // Nothing there (every later start): no error.
        OldLiveUpdates.clear(c)
    }
}
