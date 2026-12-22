package com.ensydo.app

import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ShareIntentPluginTest {

    private companion object {
        const val OWN = "com.ensydo.app"
    }

    @Test
    fun oneFile() {
        val u = Uri.parse("content://x/1")
        assertEquals(listOf(u), ShareIntentPlugin.streams(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, u), OWN))
    }

    @Test
    fun severalFiles() {
        val list = arrayListOf(Uri.parse("content://x/1"), Uri.parse("content://x/2"))
        assertEquals(list, ShareIntentPlugin.streams(Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, list), OWN))
    }

    @Test
    fun textOnly() {
        assertEquals(emptyList<Uri>(), ShareIntentPlugin.streams(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, "hi"), OWN))
        assertEquals(emptyList<Uri>(), ShareIntentPlugin.streams(Intent(Intent.ACTION_SEND_MULTIPLE), OWN))
    }

    @Test
    fun onlyOtherAppsContentUris() {
        val ok = Uri.parse("content://com.android.providers.media.documents/document/1")
        val list = arrayListOf(
            ok,
            Uri.parse("file:///data/data/com.ensydo.app/files/native/snapshot.json"),
            Uri.parse("content://com.ensydo.app.fileprovider/x"),
            Uri.parse("content://com.ensydo.app/x"),
            // With a user in front, Android opens the same provider.
            Uri.parse("content://0@com.ensydo.app.fileprovider/x"),
            Uri.parse("content://0%40com.ensydo.app.fileprovider/x"),
            Uri.parse("content:///no-authority"),
        )
        val intent = Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, list)
        assertEquals(listOf(ok), ShareIntentPlugin.streams(intent, OWN))
    }
}
