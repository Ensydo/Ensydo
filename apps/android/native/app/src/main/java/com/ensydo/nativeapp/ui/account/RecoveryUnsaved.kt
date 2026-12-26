package com.ensydo.nativeapp.ui.account

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.ensydo.nativeapp.core.Session

/**
 * Whose recovery key was made on this phone and never saved (the web's `ensydo:recovery-unsaved:<user>`,
 * which the update brings along: OldSettings.kt): Settings asks until a key is (434VYjvr). Only user ids,
 * so an account's stays over a log-out.
 */
// @feature:backup.recovery-key
class RecoveryUnsaved(private val prefs: () -> SharedPreferences) {
    /** Counts the writes here, so what's composed reads again. */
    private var writes by mutableIntStateOf(0)

    /** Whose new key is on screen now. */
    private var showing: String? = null

    fun of(session: Session?): Boolean = session != null && !session.local && session.userId in writes.let { users() }

    /** A new key of [userId] comes on screen: unsaved from now on, also when the app is closed under it. */
    fun shows(userId: String) {
        showing = userId
        write(users() + userId)
    }

    /** "I saved it" on the key on screen. */
    fun kept() {
        showing?.let(::saved)
        showing = null
    }

    /** The key [userId] has now is saved: made anew and typed in again, or checked. */
    fun saved(userId: String) {
        if (userId in users()) write(users() - userId)
    }

    private fun users(): Set<String> = prefs().getStringSet(KEY, null).orEmpty()

    private fun write(users: Set<String>) {
        prefs().edit().putStringSet(KEY, users).apply()
        writes++
    }

    companion object {
        /** In the "ensydo" preferences. */
        const val KEY = "recovery-unsaved"
    }
}
