package com.ensydo.nativeapp.capture

import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What another app's share carries, read off its intent; our own files and file:// never. */
@RunWith(RobolectricTestRunner::class)
class SharedInTest {
    private val own = "com.ensydo.nativeapp"

    // @feature:capture.share-target
    @Test
    fun aSharedPageIsItsTitleAndLink() {
        val i = Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, "A page")
            .putExtra(Intent.EXTRA_TEXT, "https://example.com/page")
        val s = SharedIn.read(i, own, 5)!!
        assertEquals("A page", s.title)
        assertEquals("https://example.com/page", s.text)
        assertEquals(emptyList<Uri>(), s.files)
        // Taken once: a recreated activity doesn't add it again.
        assertEquals(Intent.ACTION_MAIN, i.action)
        assertNull(SharedIn.read(i, own, 6))
    }

    // @feature:capture.share-target
    @Test
    fun onlyOtherAppsContentIsTaken() {
        val theirs = Uri.parse("content://com.example.photos/1")
        val i = Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/*").putParcelableArrayListExtra(
            Intent.EXTRA_STREAM,
            arrayListOf(theirs, Uri.parse("content://$own.files/x"), Uri.parse("content://0@$own/y"), Uri.parse("file:///data/data/$own/db")),
        )
        assertEquals(listOf(theirs), SharedIn.read(i, own, 5)!!.files)
    }

    // @feature:capture.share-target
    @Test
    fun nothingSharedIsNoShare() {
        assertNull(SharedIn.read(Intent(Intent.ACTION_SEND), own, 5))
        assertNull(SharedIn.read(Intent(Intent.ACTION_VIEW).putExtra(Intent.EXTRA_TEXT, "x"), own, 5))
        assertNull(SharedIn.read(null, own, 5))
    }
}
