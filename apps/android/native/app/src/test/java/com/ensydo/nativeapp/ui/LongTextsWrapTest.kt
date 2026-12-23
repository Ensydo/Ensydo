package com.ensydo.nativeapp.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * `Txt` shows one line and cuts the rest off, for titles in rows. A sentence given to it as it is
 * was so cut on a phone (the voice sheet's note on where speech goes; a routine's hint in German):
 * a long text says how many lines it may take.
 */
class LongTextsWrapTest {
    @Test
    fun aLongTextSaysHowManyLinesItTakes() {
        val string = Regex("<string name=\"([^\"]+)\"[^>]*>(.*?)</string>", RegexOption.DOT_MATCHES_ALL)
        val long = listOf("values", "values-de")
            .flatMap { File("src/main/res/$it").listFiles().orEmpty().toList() }
            .flatMap { f -> string.findAll(f.readText()).filter { it.groupValues[2].length > LINE }.map { it.groupValues[1] } }
            .toSet()
        assert(long.size > 100) { "no texts at ${File("src/main/res").absolutePath}" }
        val name = Regex("""R\.string\.(\w+)""")
        val cut = File("src/main/java").walk().filter { it.extension == "kt" }.flatMap { f ->
            val code = f.readText()
            Regex("""\bTxt\(""").findAll(code).map { arguments(code, it.range.last + 1) }
                .filter { "maxLines" !in it }
                .flatMap { args -> name.findAll(args).map { it.groupValues[1] } }
                .filter { it in long }
                .map { "${f.name}: $it" }
        }.toList()
        assertEquals("give these Txt a maxLines", emptyList<String>(), cut)
    }

    /** What's between the parenthesis opened before [from] and its own. */
    private fun arguments(code: String, from: Int): String {
        var open = 1
        var i = from
        while (open > 0) when (code[i++]) {
            '(' -> open++
            ')' -> open--
        }
        return code.substring(from, i - 1)
    }

    private companion object {
        /** About what a phone shows on a line of small text at a large font. */
        const val LINE = 38
    }
}
