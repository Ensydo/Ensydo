package com.ensydo.nativeapp.ui

import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.lucide.List
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/** A list's icon the app doesn't bundle (3KkysFsI: Agents' `bot`) draws Lucide's own paths, not `list`. */
class NamedGlyphComposeTest : NotesComposeTest() {
    @Test
    fun anUnbundledIconDrawsItsOwnPathsFromTheWholeSet() {
        val set = runBlocking { Icons.lucide(ApplicationProvider.getApplicationContext()) }
        var drawn: List<String>? = null
        var unknown: List<String>? = null
        rule.setContent {
            drawn = lucidePaths("bot")
            unknown = lucidePaths("no-such-icon")
        }
        rule.waitForIdle()
        assertEquals(set.paths("bot"), drawn)
        assertNotEquals(LucidePaths.List, drawn)
        assertEquals(LucidePaths.List, unknown)
    }
}
