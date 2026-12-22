package com.ensydo.nativeapp.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A process's first call into the Rust library goes through [CoreLibrary]: two threads that make
 * it at once can wait for each other forever (a cold start did, about one in fourteen on the
 * emulator). This reads the app's sources and fails on a call that may be the first and doesn't.
 */
class CoreLibraryTest {
    /** They're handed an open core or store, so the library is loaded; and [CoreLibrary] itself. */
    private val after = setOf("Driver.kt", "CoreReaders.kt", "CoreLibrary.kt")

    @Test
    fun everyCallThatMayBeTheFirstWaitsForTheLibrary() {
        val files = File("src/main/java").walkTopDown().filter { it.isFile && it.extension == "kt" && it.name !in after }.toList()
        assertTrue("the app's sources", files.size > 20)
        assertEquals("calls into the Rust library outside CoreLibrary's rust { }", emptyList<String>(), files.flatMap { ungated(it.name, it.readText()) })
    }

    @Test
    fun theCheckCatchesWhatItIsFor() {
        val import = "import uniffi.ensydo_core_uniffi.joinLink\n"
        assertEquals(1, ungated("A.kt", import + "val a = joinLink(url)").size)
        assertEquals(1, ungated("A.kt", import + "val b = rust { joinLink(url) }\nval a = joinLink(url)").size)
        assertEquals(0, ungated("A.kt", import + "val a = rust { joinLink(url) }").size)
        assertEquals(0, ungated("A.kt", import + "fun joinLink(url: String) = rust { joinLink(url) }").size)
        val store = "import uniffi.ensydo_core_uniffi.SqliteStore\n"
        assertEquals(1, ungated("A.kt", store + "val s = SqliteStore.open(path)").size)
        assertEquals(0, ungated("A.kt", store + "CoreLibrary.load()\nval s = SqliteStore.open(path)").size)
        assertEquals(1, ungated("A.kt", "val a = uniffi.ensydo_core_uniffi.joinLink(url)").size)
        assertEquals(1, ungated("A.kt", "import uniffi.ensydo_core_uniffi.*").size)
    }

    /** The lines of [source] that call the library with neither `rust {` before on the line nor `CoreLibrary.load()` in the 12 lines above. */
    private fun ungated(name: String, source: String): List<String> {
        val lines = source.lines()
        val imported = lines.mapNotNull { IMPORT.find(it)?.groupValues?.get(1) }
        val call = Regex("""\bfun\s+\w+\(|\buniffi\.\w+\.\w+|\b(${(imported + "uniffi_").joinToString("|") { Regex.escape(it) }})(\.\w+)?\(""")
        return lines.withIndex().filter { (i, line) ->
            if (line.startsWith("import ")) return@filter line.startsWith("import uniffi.") && line.trim().endsWith("*")
            val first = call.findAll(line).firstOrNull { !it.value.startsWith("fun ") } ?: return@filter false
            val gated = "rust {" in line.substring(0, first.range.first) || lines.subList(maxOf(0, i - 12), i).any { "CoreLibrary.load()" in it }
            !gated
        }.map { (i, line) -> "$name:${i + 1}: ${line.trim()}" }
    }

    private companion object {
        val IMPORT = Regex("""^import uniffi\.\w+\.(\w+)""")
    }
}
