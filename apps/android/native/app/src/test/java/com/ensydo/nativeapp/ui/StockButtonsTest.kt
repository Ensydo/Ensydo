package com.ensydo.nativeapp.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * M3's own text button writes in `primary`, the fill blue, which can't be read on a dark card:
 * every screen uses ours ([TextButton] in Material.kt), which looks the same in code.
 */
class StockButtonsTest {
    @Test
    fun noScreenUsesTheStockTextButton() {
        val stock = Regex("""^import androidx\.compose\.material3\.(TextButton|\*)$""", RegexOption.MULTILINE)
        val files = File("src/main/java").walk().filter { it.extension == "kt" }.toList()
        assertTrue(files.isNotEmpty())
        assertEquals(emptyList<String>(), files.filter { stock.containsMatchIn(it.readText()) }.map { it.name })
    }
}
