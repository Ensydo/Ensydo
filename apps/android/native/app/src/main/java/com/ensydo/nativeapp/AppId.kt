package com.ensydo.nativeapp

/**
 * The two IDs this app is built with (`ensydoAppId` in gradle.properties): its own, beside the
 * Capacitor app, and that app's, as its update in place (docs/native-switch.md). The code's package
 * stays com.ensydo.nativeapp under both.
 */
object AppId {
    /** The Capacitor app's: links, sign-ins and passkeys of the servers name it. */
    const val CAPACITOR = "com.ensydo.app"
}
