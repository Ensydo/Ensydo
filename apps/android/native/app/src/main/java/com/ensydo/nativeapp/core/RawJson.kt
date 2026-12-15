package com.ensydo.nativeapp.core

/**
 * Reads JSON the core wrote without parsing and writing it again: a request's effect goes on to
 * the store as the exact text the core sent. Going through a JSON library would reorder a
 * payload's keys and may reformat its numbers, so what the store writes would no longer be what
 * the core decided (crates/docs/core-pattern.md, "Encoding"). Only finds where values start and
 * end; never decodes one.
 */
internal object RawJson {
    /** The raw text of each element of the top-level array in [json]. */
    fun elements(json: String): List<String> {
        var i = skipWs(json, 0)
        require(i < json.length && json[i] == '[') { "not an array" }
        i = skipWs(json, i + 1)
        val out = mutableListOf<String>()
        if (i < json.length && json[i] == ']') return out
        while (true) {
            val end = valueEnd(json, i)
            out += json.substring(i, end)
            i = skipWs(json, end)
            require(i < json.length) { "unterminated array" }
            when (json[i]) {
                ',' -> i = skipWs(json, i + 1)
                ']' -> return out
                else -> throw IllegalArgumentException("bad array at $i")
            }
        }
    }

    /** The raw text of the value under [key] in the top-level object [json], or null. */
    fun field(json: String, key: String): String? {
        var i = skipWs(json, 0)
        require(i < json.length && json[i] == '{') { "not an object" }
        i = skipWs(json, i + 1)
        if (i < json.length && json[i] == '}') return null
        while (true) {
            val keyEnd = valueEnd(json, i)
            // Keys the core writes are plain names (serde's field names): no escapes to undo.
            val name = json.substring(i + 1, keyEnd - 1)
            i = skipWs(json, keyEnd)
            require(i < json.length && json[i] == ':') { "bad object at $i" }
            i = skipWs(json, i + 1)
            val end = valueEnd(json, i)
            if (name == key) return json.substring(i, end)
            i = skipWs(json, end)
            require(i < json.length) { "unterminated object" }
            when (json[i]) {
                ',' -> i = skipWs(json, i + 1)
                '}' -> return null
                else -> throw IllegalArgumentException("bad object at $i")
            }
        }
    }

    private fun skipWs(s: String, from: Int): Int {
        var i = from
        while (i < s.length && s[i].isWhitespace()) i++
        return i
    }

    /** Where the value starting at [from] ends (exclusive). */
    private fun valueEnd(s: String, from: Int): Int {
        require(from < s.length) { "missing value" }
        return when (s[from]) {
            '"' -> {
                var i = from + 1
                while (i < s.length) {
                    when (s[i]) {
                        '\\' -> i += 2
                        '"' -> return i + 1
                        else -> i++
                    }
                }
                throw IllegalArgumentException("unterminated string")
            }
            '{', '[' -> {
                var depth = 0
                var i = from
                while (i < s.length) {
                    when (s[i]) {
                        '"' -> {
                            i = valueEnd(s, i)
                            continue
                        }
                        '{', '[' -> depth++
                        '}', ']' -> if (--depth == 0) return i + 1
                    }
                    i++
                }
                throw IllegalArgumentException("unterminated value")
            }
            else -> {
                var i = from
                while (i < s.length && s[i] !in ",}] \n\r\t") i++
                i
            }
        }
    }
}
