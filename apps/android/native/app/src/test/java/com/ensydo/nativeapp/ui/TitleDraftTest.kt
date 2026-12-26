package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A task's title as typed on its card, while saves come back late and others rename it. */
class TitleDraftTest {
    private fun TitleDraft.type(to: String) {
        text = to
    }

    @Test
    fun aSaveComingBackLateLeavesWhatWasTypedSince() {
        val d = TitleDraft("Team lunch")
        d.type("Team lunch with ")
        assertEquals("Team lunch with" to "Team lunch", d.flush())
        d.take("Team lunch with")
        assertEquals("Team lunch with ", d.text)
        d.type("Team lunch with Ma")
        d.flush()
        d.type("Team lunch with Mara")
        assertEquals("Team lunch with Mara" to "Team lunch with Ma", d.flush())
        d.take("Team lunch with Ma")
        assertEquals("Team lunch with Mara", d.text)
        d.take("Team lunch with Mara")
        assertEquals("Team lunch with Mara", d.text)
        assertNull(d.flush())
    }

    @Test
    fun aSaveThatComesBackAfterTheirNameWins() {
        val d = TitleDraft("Lunch")
        d.type("Mine")
        d.flush()
        d.take("Theirs")
        assertEquals("Theirs", d.text)
        d.take("Mine")
        assertEquals("Mine", d.text)
        assertNull(d.flush())
    }

    @Test
    fun anEmptiedTitleKeepsTheTasks() {
        val d = TitleDraft("Lunch")
        d.type("  ")
        assertNull(d.flush())
        assertEquals("Lunch", d.stored)
    }
}
