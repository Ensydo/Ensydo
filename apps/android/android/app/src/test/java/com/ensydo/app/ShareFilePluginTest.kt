package com.ensydo.app

import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ShareFilePluginTest : AppTest() {

    /** A viewer's Share (5flV9Rrl): the file goes to the other app through our FileProvider. */
    @Test
    fun aSharedFileGoesThroughOurFileProvider() {
        val file = ShareFilePlugin.place(c, "Scan 1.pdf")
        file.writeText("pdf")
        val send = ShareFilePlugin.sendIntent(c, file, "application/pdf")
        assertEquals(Intent.ACTION_SEND, send.action)
        assertEquals("application/pdf", send.type)
        @Suppress("DEPRECATION")
        val uri = send.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)!!
        assertEquals("content", uri.scheme)
        assertEquals("${c.packageName}.fileprovider", uri.authority)
        assertTrue("its own name: $uri", uri.toString().endsWith("/Scan%201.pdf"))
        assertTrue(send.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        // The other app reads what was written.
        assertEquals("pdf", c.contentResolver.openInputStream(uri)!!.bufferedReader().readText())
    }

    /** Shared files stay a day (the other app may read them late), then go. */
    @Test
    fun oldSharedFilesAreClearedAfterADay() {
        val old = ShareFilePlugin.place(c, "old.txt").apply { writeText("a") }
        val fresh = ShareFilePlugin.place(c, "fresh.txt").apply { writeText("b") }
        val now = System.currentTimeMillis()
        old.parentFile!!.setLastModified(now - 25 * 60 * 60 * 1000L)
        ShareFilePlugin.clearOld(c, now)
        assertTrue(!old.exists())
        assertTrue(fresh.exists())
    }

    @Test
    fun aNameNeverLeavesItsFolder() {
        assertEquals("x.png", ShareFilePlugin.safeName("../../x.png"))
        assertEquals("file", ShareFilePlugin.safeName(".."))
        assertEquals("file", ShareFilePlugin.safeName(" "))
        assertTrue(ShareFilePlugin.place(c, "../a.txt").parentFile!!.parentFile!!.name == "shared")
    }
}
