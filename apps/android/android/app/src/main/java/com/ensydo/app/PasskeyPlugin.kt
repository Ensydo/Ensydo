package com.ensydo.app

import android.os.Build
import androidx.core.content.ContextCompat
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
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Passkeys for the server's domain through Android's Credential Manager: WebViews have no
 * WebAuthn. Takes and returns WebAuthn's JSON forms as strings, so the web code treats them like
 * the browser's (apps/web/src/lib/passkeys.ts); the PRF extension passes through both ways. The
 * server's /.well-known/assetlinks.json names this app, which lets it use the domain's passkeys.
 *
 * Errors are rejected with a code: `cancelled` (the user closed the sheet), `none` (no passkey
 * or no provider here), `exists` (this provider has one for the account already), `failed`.
 */
@CapacitorPlugin(name = "Passkey")
class PasskeyPlugin : Plugin() {

    private val manager by lazy { CredentialManager.create(context) }

    /** Passkeys need Android 9; below that Credential Manager has none. */
    @PluginMethod
    fun available(call: PluginCall) {
        call.resolve(JSObject().put("available", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P))
    }

    @PluginMethod
    fun create(call: PluginCall) {
        val request = call.getString("request") ?: return call.reject("request missing", "failed")
        manager.createCredentialAsync(
            activity,
            CreatePublicKeyCredentialRequest(request),
            null,
            ContextCompat.getMainExecutor(context),
            object : CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException> {
                override fun onResult(result: CreateCredentialResponse) {
                    val json = (result as? CreatePublicKeyCredentialResponse)?.registrationResponseJson
                        ?: return call.reject("not a passkey", "failed")
                    call.resolve(JSObject().put("response", json))
                }

                override fun onError(e: CreateCredentialException) {
                    val code = when {
                        e is CreateCredentialCancellationException -> "cancelled"
                        e is CreateCredentialNoCreateOptionException -> "none"
                        e is CreatePublicKeyCredentialDomException &&
                            e.type.endsWith("INVALID_STATE_ERROR") -> "exists"
                        else -> "failed"
                    }
                    call.reject("${e.type}: ${e.message}", code)
                }
            },
        )
    }

    /**
     * Signs in (or unlocks) with a passkey. `immediate`: only if one is on this phone already,
     * without offering other devices or a QR code; for asking right when the login screen opens.
     */
    @PluginMethod
    fun get(call: PluginCall) {
        val request = call.getString("request") ?: return call.reject("request missing", "failed")
        manager.getCredentialAsync(
            activity,
            GetCredentialRequest(
                listOf(GetPublicKeyCredentialOption(request)),
                preferImmediatelyAvailableCredentials = call.getBoolean("immediate", false)!!,
            ),
            null,
            ContextCompat.getMainExecutor(context),
            object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                override fun onResult(result: GetCredentialResponse) {
                    val json = (result.credential as? PublicKeyCredential)?.authenticationResponseJson
                        ?: return call.reject("not a passkey", "failed")
                    call.resolve(JSObject().put("response", json))
                }

                override fun onError(e: GetCredentialException) {
                    val code = when (e) {
                        is GetCredentialCancellationException -> "cancelled"
                        is NoCredentialException -> "none"
                        else -> "failed"
                    }
                    call.reject("${e.type}: ${e.message}", code)
                }
            },
        )
    }
}
