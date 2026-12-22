package com.ensydo.nativeapp.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** An arc's flags reach Compose's PathParser as numbers of their own (gu2BJ9B8: a book was drawn as a box). */
class SpacedArcsTest {
    @Test
    fun flagsStandApart() {
        assertEquals("M1 2a2 2 0 0 0 22 17V5", spacedArcs("M1 2a2 2 0 0022 17V5"))
        assertEquals("A5 5 0 0 1 4 2 5 5 0 0 1 4 -2z", spacedArcs("A5 5 0 014 2 5 5 0 014-2z"))
        assertEquals("a.5 .5 0 0 1 .923 0L11 16", spacedArcs("a.5.5 0 0 1 .923 0L11 16"))
        assertEquals("a1 1 0 1 0 -1.5 .5", spacedArcs("a1,1,0,10-1.5.5"))
        assertEquals("M5 7h3", spacedArcs("M5 7h3"))
    }

    /** Every icon the app can draw: the picker's and the bundled ones. */
    @Test
    fun everyIconsArcsAreWhole() {
        val picker = File("src/main/assets/lucide.json").readText()
        val bundled = File("src/main/java/com/ensydo/nativeapp/ui").walk().filter { it.extension == "kt" }.map { it.readText() }
        val paths = (sequenceOf(picker) + bundled).flatMap { Regex("\"([Mm] ?-?[\\d.][^\"]*)\"").findAll(it) }.map { it.groupValues[1] }.toList()
        assertTrue("only ${paths.size} paths found", paths.size > 9000)
        for (d in paths) {
            for (arc in Regex("[Aa]([^A-Za-z]*)").findAll(spacedArcs(d))) {
                val n = arc.groupValues[1].trim().split(' ')
                assertEquals(d, 0, n.size % 7)
                n.chunked(7).forEach { assertTrue(d, it[3] in FLAGS && it[4] in FLAGS) }
            }
        }
    }

    private companion object {
        val FLAGS = setOf("0", "1")
    }
}
