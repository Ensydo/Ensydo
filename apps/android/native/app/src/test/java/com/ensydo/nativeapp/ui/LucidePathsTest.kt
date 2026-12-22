package com.ensydo.nativeapp.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The icons' path data in the sources: an arc's flags stand apart (`0 0 0 12 2`). Lucide writes them
 * run together (`0 0012 2`), which Compose's PathParser reads as other numbers: a book, a brain or a
 * clock drew broken.
 */
class LucidePathsTest {
    private val number = Regex("""[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?""")

    /** The arcs of [d] whose values aren't sevens with a 0 or 1 for each flag. */
    private fun broken(d: String) = Regex("""[aA]([^a-df-zA-DF-Z]*)""").findAll(d).map { it.groupValues[1] }.filter { arc ->
        val v = number.findAll(arc).map { it.value }.toList()
        v.size % 7 != 0 || v.withIndex().any { (i, n) -> i % 7 in 3..4 && n != "0" && n != "1" }
    }.toList()

    @Test
    fun everyArcsFlagsStandApart() {
        val paths = File("src/main/java/com/ensydo/nativeapp/ui").walkTopDown().filter { it.extension == "kt" }
            .flatMap { f -> Regex(""""([Mm][\d\s.,\-a-zA-Z]+)"""").findAll(f.readText()).map { f.name to it.groupValues[1] } }.toList()
        assertTrue("the icons' paths", paths.size > 100)
        assertEquals(emptyList<String>(), paths.flatMap { (file, d) -> broken(d).map { "$file: $it" } })
    }

    @Test
    fun itCatchesFlagsRunTogether() {
        assertEquals(1, broken("M2 12A10 10 0 0012 2").size)
        assertEquals(0, broken("M2 12A10 10 0 0 0 12 2").size)
    }
}
