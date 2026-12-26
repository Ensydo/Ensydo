package com.ensydo.nativeapp.core

import uniffi.ensydo_core_uniffi.InternalException
import uniffi.ensydo_core_uniffi.uniffiEnsureInitialized
import uniffi.ensydo_core_uniffi.watchFaults

/**
 * The Rust library, loaded once by whoever asks first; everyone else waits here until it's done.
 * Two threads in their first call into it at once can wait for each other forever inside JNA
 * (5.17): one is making `Structure.FFIType`, whose constructor takes the lock on JNA's layouts,
 * the other holds that lock working out a layout, which needs `Structure.FFIType`. So every call
 * that may be a process's first goes through [rust] or after [load] (`CoreLibraryTest` checks it);
 * one on an open core comes after.
 */
object CoreLibrary {
    private val loaded = lazy {
        uniffiEnsureInitialized()
        // Before any other call: a panic in one that needs no core has its place noted too.
        watchFaults()
    }

    /** Waits for the library; not on the main thread. One that failed is tried again, and throws again. */
    fun load() = loaded.value
}

/**
 * A [call] into the Rust library that needs no open core. A panic in it is thrown as [CoreDied]:
 * UniFFI's own exception has its message, and Android writes what nobody catches to the phone's
 * log before any handler of ours runs.
 */
inline fun <T> rust(call: () -> T): T {
    CoreLibrary.load()
    return try {
        call()
    } catch (e: InternalException) {
        throw CoreDied(e)
    }
}
