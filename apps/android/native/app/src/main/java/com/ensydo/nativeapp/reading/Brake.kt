package com.ensydo.nativeapp.reading

import android.content.SharedPreferences

/**
 * Stops the reading of pictures on this phone once [STUCK] different files broke or hung the reader,
 * or ended the app while a PDF's pages were drawn (the platform's PDF parser does that inside the app),
 * until the app is updated: a card full of such files would cost battery and time, again and again.
 */
class Brake(version: Int, private val prefs: () -> SharedPreferences) {
    private val key = "$KEY$version"

    fun stopped(): Boolean = files().size >= STUCK

    /** [id] broke it, or may be about to: on disk before this returns. */
    fun stuck(id: String) = keep(files() + id)

    /** [id] was read, or failed harmlessly. */
    fun unstuck(id: String) {
        val now = files()
        if (id in now) keep(now - id)
    }

    private fun files(): Set<String> = prefs().getStringSet(key, null).orEmpty()

    private fun keep(ids: Set<String>) {
        val p = prefs()
        p.edit().apply {
            // What stopped another version says nothing about this one.
            p.all.keys.filter { it.startsWith(KEY) }.forEach(::remove)
            putStringSet(key, ids)
        }.commit()
    }

    internal companion object {
        const val STUCK = 3
        private const val KEY = "stuck:"
    }
}
