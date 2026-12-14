package com.ensydo.startspike

import android.os.Trace
import com.sun.jna.Native
import uniffi.ensydo_core_uniffi.uniffiEnsureInitialized

/** The Rust library's load, in its parts (each a trace section and a time: Start). */
object Lib {
    fun load() {
        part("jna") { Native.POINTER_SIZE } // JNA's classes and its own native part (libjnidispatch)
        part("dlopen") { System.loadLibrary("ensydo_core_uniffi") } // ours: the linker's work
        part("uniffi") { uniffiEnsureInitialized() } // JNA binds every function, UniFFI checks each
    }

    private inline fun part(name: String, f: () -> Unit) {
        Trace.beginSection("spike.$name")
        try {
            f()
        } finally {
            Trace.endSection()
            Start.mark(name)
        }
    }
}
