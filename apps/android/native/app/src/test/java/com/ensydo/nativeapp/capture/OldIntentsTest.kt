package com.ensydo.nativeapp.capture

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What the Capacitor app's intents ask, shortcuts pinned before the update in place included. */
@RunWith(RobolectricTestRunner::class)
class OldIntentsTest {
    private fun asked(extra: String, value: String) = OldIntents.take(Intent(Intent.ACTION_VIEW).putExtra(extra, value))

    // @feature:capture.launcher-shortcuts
    @Test
    fun eachOpensWhatItDid() {
        assertEquals(OldIntents.Link("https://app.ensydo.com/today"), asked("com.ensydo.app.OPEN_VIEW", "today"))
        assertEquals(OldIntents.Link("https://app.ensydo.com/settings/notifications"), asked("com.ensydo.app.OPEN_SETTINGS", "notifications"))
        // A notification the app before the update left.
        assertEquals(OldIntents.Link("https://app.ensydo.com/t/0b5e2c1a-7d3f-4a86"), asked("com.ensydo.app.OPEN_TASK", "0b5e2c1a-7d3f-4a86"))
        assertNull(asked("com.ensydo.app.OPEN_TASK", "a/../b"))
        assertEquals(OldIntents.NewTask(""), asked("com.ensydo.app.ADD_TASK", "inbox"))
        assertEquals(OldIntents.NewTask("half typed"), asked("com.ensydo.app.OPEN_DRAFT", "half typed"))
        assertNull(OldIntents.take(Intent(Intent.ACTION_MAIN)))
        assertNull(OldIntents.take(null))
    }

    /** Any app can send them: only a view's name goes into the link. */
    // @feature:capture.launcher-shortcuts
    @Test
    fun onlyAPlainNameIsALink() {
        for (bad in listOf("../join?code=x", "t/abc", "", "today#x")) assertNull(bad, asked("com.ensydo.app.OPEN_VIEW", bad))
    }

    // @feature:capture.launcher-shortcuts
    @Test
    fun takenOnceAndNotFromRecents() {
        val i = Intent().putExtra("com.ensydo.app.ADD_TASK", "inbox")
        assertEquals(OldIntents.NewTask(""), OldIntents.take(i))
        assertNull(OldIntents.take(i))
        val recents = Intent().putExtra("com.ensydo.app.ADD_TASK", "inbox").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(OldIntents.take(recents))
    }
}
