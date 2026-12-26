package com.ensydo.nativeapp

import android.content.Context
import android.content.Intent
import android.provider.MediaStore
import androidx.compose.runtime.Immutable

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
