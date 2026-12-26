package com.ensydo.nativeapp.store

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Play's Install Referrer (task vRcXnnYn): the `referrer` of the Play link the app was installed
 * from (FirstStart; the web's lib/play-invite.ts makes the link), read once and kept, so later starts don't ask Play again.
 */
object InstallReferrer {
    private const val PREFS = "ensydo-install-referrer"
    private const val KEY = "referrer"
    private const val TIMEOUT_MS = 3000L

    /** Asks Play for the referrer (InstallReferrerClient; a fake in tests) */
    fun interface Source { fun read(c: Context, done: (Result) -> Unit) }

    sealed interface Result {
        data class Ok(val referrer: String?) : Result
        object Gone : Result
        object Retry : Result
    }

    @Volatile var source: Source = PlaySource

    /**
     * The referrer, or null (none, or Play can't say now). Kept in the prefs once read ("" = none
     * for good), so only a passing failure (no answer in 3 s, the service away) asks again next start.
     */
    fun get(c: Context, done: (String?) -> Unit) {
        val prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.contains(KEY)) return done(prefs.getString(KEY, "")?.ifEmpty { null })
        val answered = AtomicBoolean(false)
        val finish = { result: Result ->
            if (answered.compareAndSet(false, true)) {
                when (result) {
                    is Result.Ok -> {
                        prefs.edit().putString(KEY, result.referrer ?: "").apply()
                        done(result.referrer?.ifEmpty { null })
                    }
                    Result.Gone -> {
                        prefs.edit().putString(KEY, "").apply()
                        done(null)
                    }
                    Result.Retry -> done(null)
                }
            }
        }
        Handler(Looper.getMainLooper()).postDelayed({ finish(Result.Retry) }, TIMEOUT_MS)
        try {
            source.read(c, finish)
        } catch (_: Exception) {
            finish(Result.Retry)
        }
    }

    private object PlaySource : Source {
        override fun read(c: Context, done: (Result) -> Unit) {
            val answered = AtomicBoolean(false)
            val answer = { r: Result -> if (answered.compareAndSet(false, true)) done(r) }
            val client = InstallReferrerClient.newBuilder(c).build()
            val end = { try { client.endConnection() } catch (_: Exception) {} }
            // InstallReferrer.get stops waiting after TIMEOUT_MS: don't stay bound to Play.
            Handler(Looper.getMainLooper()).postDelayed({ if (!answered.get()) end() }, TIMEOUT_MS)
            client.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(code: Int) {
                    val result = when (code) {
                        InstallReferrerClient.InstallReferrerResponse.OK ->
                            try {
                                Result.Ok(client.installReferrer.installReferrer)
                            } catch (e: Exception) {
                                Result.Retry
                            }
                        InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED,
                        InstallReferrerClient.InstallReferrerResponse.DEVELOPER_ERROR,
                        InstallReferrerClient.InstallReferrerResponse.PERMISSION_ERROR -> Result.Gone
                        else -> Result.Retry
                    }
                    end()
                    answer(result)
                }

                override fun onInstallReferrerServiceDisconnected() {
                    end()
                    answer(Result.Retry)
                }
            })
        }
    }
}
