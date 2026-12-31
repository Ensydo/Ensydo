package com.ensydo.shared

import android.app.Activity
import android.os.Build
import android.os.CancellationSignal
import androidx.credentials.CreateCredentialResponse
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import java.util.concurrent.Executor

/**
 * Passkeys for the server's domain through Android's Credential Manager, for the native
 * app's core effect. Takes and gives WebAuthn's JSON forms as strings, as the browser's; the PRF
 * extension passes through both ways. The server's /.well-known/assetlinks.json must name the app, which lets it
 * use the domain's passkeys.
 *
 * The answer is a [Result]: the credential's JSON, or a failure code: `cancelled` (the user
 * closed the sheet), `none` (no passkey or no provider here), `exists` (this provider has one for
 * the account already), `failed`. Neither carries the credential into a log.
 */
object Passkeys {

    sealed interface Result {
        /** The credential's JSON (registration or authentication response). */
        class Done(val response: String) : Result

        class Failed(val code: String, val reason: String) : Result
    }

    /** Passkeys need Android 9; below that Credential Manager has none. */
    fun available(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P

    /**
     * Creates a passkey from WebAuthn's creation options (JSON). [activity] shows the system's
     * sheet; [done] runs on [executor].
     */
    fun create(activity: Activity, request: String, executor: Executor, done: (Result) -> Unit) {
        CredentialManager.create(activity).createCredentialAsync(
            activity,
            CreatePublicKeyCredentialRequest(request),
            null,
            executor,
            object : CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException> {
                override fun onResult(result: CreateCredentialResponse) {
                    val json = (result as? CreatePublicKeyCredentialResponse)?.registrationResponseJson
                    done(json?.let { Result.Done(it) } ?: Result.Failed("failed", "not a passkey"))
                }

                override fun onError(e: CreateCredentialException) {
                    done(Result.Failed(createCode(e), "${e.type}: ${e.message}"))
                }
            },
        )
    }

    /**
     * Signs in (or unlocks) with a passkey, from WebAuthn's request options (JSON). `immediate`:
     * only if one is on this phone already, without offering other devices or a QR code; for
     * asking right when the sign-in screen opens. [cancel] takes the sheet away again.
     */
    fun get(activity: Activity, request: String, immediate: Boolean, executor: Executor, cancel: CancellationSignal?, done: (Result) -> Unit) {
        CredentialManager.create(activity).getCredentialAsync(
            activity,
            GetCredentialRequest(
                listOf(GetPublicKeyCredentialOption(request)),
                preferImmediatelyAvailableCredentials = immediate,
            ),
            cancel,
            executor,
            object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                override fun onResult(result: GetCredentialResponse) {
                    val json = (result.credential as? PublicKeyCredential)?.authenticationResponseJson
                    done(json?.let { Result.Done(it) } ?: Result.Failed("failed", "not a passkey"))
                }

                override fun onError(e: GetCredentialException) {
                    done(Result.Failed(getCode(e), "${e.type}: ${e.message}"))
                }
            },
        )
    }

    fun createCode(e: CreateCredentialException): String = when {
        e is CreateCredentialCancellationException -> "cancelled"
        e is CreateCredentialNoCreateOptionException -> "none"
        e is CreatePublicKeyCredentialDomException && e.type.endsWith("INVALID_STATE_ERROR") -> "exists"
        else -> "failed"
    }

    fun getCode(e: GetCredentialException): String = when (e) {
        is GetCredentialCancellationException -> "cancelled"
        is NoCredentialException -> "none"
        else -> "failed"
    }
}
