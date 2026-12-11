package com.ensydo.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.net.Uri
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult

/**
 * The document scanner in the Play build: ML Kit's, whose screens and models come with Google
 * Play services (the same scanner as Google Drive's), so it adds next to nothing to the APK. Only
 * offered where Play services are there; Play services load it on first use.
 */
object Scanner {
    fun available(c: Context): Boolean =
        try {
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c) == ConnectionResult.SUCCESS
        } catch (_: Exception) {
            false
        }

    fun start(a: Activity, ready: (IntentSender) -> Unit, failed: (Exception) -> Unit) {
        val options = GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(true)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .build()
        GmsDocumentScanning.getClient(options).getStartScanIntent(a)
            .addOnSuccessListener(ready)
            .addOnFailureListener(failed)
    }

    fun pdf(data: Intent?): Uri? = GmsDocumentScanningResult.fromActivityResultIntent(data)?.pdf?.uri
}
