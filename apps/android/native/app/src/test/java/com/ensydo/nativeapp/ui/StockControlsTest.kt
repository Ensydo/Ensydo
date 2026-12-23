package com.ensydo.nativeapp.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/** Buttons and tick boxes come from Material.kt and Widgets.kt, with our corners, never straight from M3 (Q6BXypaW). */
class StockControlsTest {
    @Test
    fun noStockButtonsOrTickBoxes() {
        val sources = File("src/main/java").walk().filter { it.extension == "kt" }.toList()
        assert(sources.size > 100) { "no sources at ${File("src/main/java").absolutePath}" }
        val stock = Regex("""^import androidx\.compose\.material3\.(Button|ElevatedButton|FilledTonalButton|OutlinedButton|TextButton|Checkbox|\*)$""")
        val found = sources.flatMap { f -> f.readLines().filter { stock.matches(it.trim()) }.map { "${f.name}: $it" } }
        assertEquals(emptyList<String>(), found)
    }
}
