package com.ensydo.nativeapp

/** A bug put in on purpose, picked with `setprop debug.ensydo.bug <name>`: never on main. */
internal object Planted {
    private val name = runCatching { Runtime.getRuntime().exec(arrayOf("getprop", "debug.ensydo.bug")).inputStream.bufferedReader().readText().trim() }.getOrDefault("")

    fun has(bug: String) = name == bug
}
