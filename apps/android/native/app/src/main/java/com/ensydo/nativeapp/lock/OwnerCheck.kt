package com.ensydo.nativeapp.lock

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import com.ensydo.nativeapp.R
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What came of asking for the phone's owner. */
enum class Owner {
    /** Fingerprint, face or the phone's own PIN, pattern or password was right. */
    There,

    /** Cancelled, wrong, or anything not known to be right. */
    NotShown,

    /** The phone has no screen lock (any more): there's nothing to ask for. */
    NoScreenLock,
}

/**
 * Asks Android whether the phone's owner is there. Android 11 on: its sheet, with fingerprint or
 * face and the phone's PIN; where that fails for another reason than a no (a broken or busy
 * sensor), and before Android 11, its own page for the PIN, which takes a fingerprint too. So
 * whoever knows the phone's PIN always gets in, and no sensor locks anyone out.
 *
 * One question at a time, held in memory: an answer to an older one, or to one of a process that
 * ended, counts for nothing. Made with the activity (its result launcher). On the main thread.
 */
class OwnerCheck(private val activity: ComponentActivity) {
    private class Ask(val confirm: Boolean) {
        val answer = CompletableDeferred<Owner>()
        val stop = CancellationSignal()
    }

    private var ask: Ask? = null

    /** The phone's own page is up: it stops our activity, which isn't leaving the app. */
    var onPage = false
        private set

    val asking: Boolean get() = ask != null

    /** [onPage] is being started: not another app started for its result. */
    var starting = false
        private set

    private val page = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val of = ask.takeIf { onPage }
        onPage = false
        of?.let { end(it, if (r.resultCode == Activity.RESULT_OK) Owner.There else Owner.NotShown) }
    }

    private val keyguard get() = activity.getSystemService(KeyguardManager::class.java)

    /** Whether the phone has a PIN, pattern or password at all. */
    suspend fun secure(): Boolean = withContext(Dispatchers.IO) { keyguard.isDeviceSecure }

    /** [confirm]: a face alone isn't enough, it's followed by a tap (changing the lock). */
    suspend fun ask(confirm: Boolean = false): Owner {
        if (ask != null) return Owner.NotShown
        val a = Ask(confirm)
        ask = a
        try {
            if (!secure()) return Owner.NoScreenLock
            // (Left meanwhile.)
            if (ask !== a) return Owner.NotShown
            if (Build.VERSION.SDK_INT >= 30) sheet(a) else page(a)
            return a.answer.await()
        } finally {
            if (ask === a) ask = null
        }
    }

    /** The app is left: the question goes, and is asked anew on the way back. Not the phone's own page, which is why we're stopped. */
    fun left() {
        val a = ask?.takeUnless { onPage } ?: return
        end(a, Owner.NotShown)
        a.stop.cancel()
    }

    private fun end(a: Ask, with: Owner) {
        if (ask !== a) return
        ask = null
        a.answer.complete(with)
    }

    @RequiresApi(30)
    private fun sheet(a: Ask) {
        val answers = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = end(a, Owner.There)

            override fun onAuthenticationError(code: Int, text: CharSequence?) {
                when (code) {
                    BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT ->
                        end(a, Owner.NotShown)
                    else -> {
                        Log.w(TAG, "the phone's sheet couldn't ask ($code)")
                        page(a)
                    }
                }
            }
        }
        try {
            BiometricPrompt.Builder(activity)
                .setTitle(activity.getString(R.string.app_lock_prompt))
                .setAllowedAuthenticators(Authenticators.BIOMETRIC_WEAK or Authenticators.DEVICE_CREDENTIAL)
                .setConfirmationRequired(a.confirm)
                .build()
                .authenticate(a.stop, activity.mainExecutor, answers)
        } catch (e: RuntimeException) {
            Log.w(TAG, "the phone's sheet couldn't start: ${e::class.simpleName}")
            page(a)
        }
    }

    private fun page(a: Ask) {
        if (ask !== a) return
        @Suppress("DEPRECATION")
        val intent = keyguard.createConfirmDeviceCredentialIntent(activity.getString(R.string.app_lock_prompt), null)
            ?: return end(a, Owner.NotShown)
        starting = true
        try {
            page.launch(intent)
            onPage = true
        } catch (e: RuntimeException) {
            Log.w(TAG, "the phone's page couldn't start: ${e::class.simpleName}")
            end(a, Owner.NotShown)
        } finally {
            starting = false
        }
    }

    private companion object {
        const val TAG = "EnsydoLock"
    }
}
