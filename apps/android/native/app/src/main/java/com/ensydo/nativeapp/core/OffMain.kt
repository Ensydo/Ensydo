package com.ensydo.nativeapp.core

import android.os.Looper
import android.util.Log
import com.ensydo.nativeapp.BuildConfig
import java.util.concurrent.ConcurrentHashMap

/**
 * The main thread only draws: no call into the Rust core, SQLite, crypto, JSON, file or network
 * work on it. Put [check] before each such call: a debug build throws, a release build logs it
 * once per [what].
 */
object OffMain {
    private val logged = ConcurrentHashMap.newKeySet<String>()

    fun check(what: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) return
        if (BuildConfig.DEBUG) throw IllegalStateException("$what on the main thread")
        if (logged.add(what)) Log.e("EnsydoOffMain", "$what on the main thread")
    }
}
