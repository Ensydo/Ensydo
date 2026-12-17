package com.ensydo.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.net.Uri
import android.provider.MediaStore
import androidx.compose.runtime.Immutable
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult

/**
 * What the attach button offers beyond the pickers on this phone (attachments.camera-scan): Take
 * a photo where a camera app takes `ACTION_IMAGE_CAPTURE`, Scan a document where Google Play
 * services are there to run the scanner. Found off the main thread ([of]).
 */
@Immutable
data class AttachSources(val camera: Boolean = false, val scan: Boolean = false) {
    companion object {
        /** This phone's (package manager and Play services calls: not on the main thread). */
        fun of(context: Context) = AttachSources(
            camera = runCatching { Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(context.packageManager) != null }.getOrDefault(false),
            scan = Scanner.available(context),
        )
    }
}

/**
 * The document scanner: ML Kit's, whose screens and models come with Google Play services (the
 * same scanner as Google Drive's and the Capacitor app's Scanner.kt), so it adds next to nothing to
 * the APK. The app ships through Play but may run where Play services are missing or old: it's
 * offered only where they're there, and a scanner that doesn't start says so
 * (docs/decisions/native-app-document-scanner-with-a-runtime-check.md).
 */
object Scanner {
    fun available(c: Context): Boolean =
        try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }

    /** Asks Play services for the scanner's screen: [ready] launches it, [failed] when there's none. */
    fun start(a: Activity, ready: (IntentSender) -> Unit, failed: () -> Unit) {
        try {
            val options = GmsDocumentScannerOptions.Builder()
                .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
                .setGalleryImportAllowed(true)
                .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
                .build()
            GmsDocumentScanning.getClient(options).getStartScanIntent(a)
                .addOnSuccessListener(ready)
                .addOnFailureListener { failed() }
        } catch (_: Exception) {
            failed()
        }
    }

    /** The scanned pages as one PDF; null when the scan was left. */
    fun pdf(data: Intent?): Uri? = runCatching { GmsDocumentScanningResult.fromActivityResultIntent(data)?.pdf?.uri }.getOrNull()
}
