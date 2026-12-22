package com.ensydo.app

import androidx.core.content.ContextCompat
import com.ensydo.shared.Passkeys
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Passkeys for the server's domain through Android's Credential Manager (:shared's [Passkeys]):
 * WebViews have no WebAuthn. Takes and returns WebAuthn's JSON forms as strings, so the web code
 * treats them like the browser's (apps/web/src/lib/passkeys.ts); the PRF extension passes through
 * both ways. The server's /.well-known/assetlinks.json names this app, which lets it use the
 * domain's passkeys.
 *
 * Errors are rejected with a code: `cancelled` (the user closed the sheet), `none` (no passkey
 * or no provider here), `exists` (this provider has one for the account already), `failed`.
 */
@CapacitorPlugin(name = "Passkey")
class PasskeyPlugin : Plugin() {

    /** Passkeys need Android 9; below that Credential Manager has none. */
    @PluginMethod
    fun available(call: PluginCall) {
        call.resolve(JSObject().put("available", Passkeys.available()))
    }

    @PluginMethod
    fun create(call: PluginCall) {
        val request = call.getString("request") ?: return call.reject("request missing", "failed")
        Passkeys.create(activity, request, ContextCompat.getMainExecutor(context)) { answer(call, it) }
    }

    /**
     * Signs in (or unlocks) with a passkey. `immediate`: only if one is on this phone already,
     * without offering other devices or a QR code; for asking right when the login screen opens.
     */
    @PluginMethod
    fun get(call: PluginCall) {
        val request = call.getString("request") ?: return call.reject("request missing", "failed")
        val immediate = call.getBoolean("immediate", false)!!
        Passkeys.get(activity, request, immediate, ContextCompat.getMainExecutor(context)) { answer(call, it) }
    }

    private fun answer(call: PluginCall, result: Passkeys.Result) = when (result) {
        is Passkeys.Result.Done -> call.resolve(JSObject().put("response", result.response))
        is Passkeys.Result.Failed -> call.reject(result.reason, result.code)
    }
}
