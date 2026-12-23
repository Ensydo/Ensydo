package com.ensydo.nativeapp.capture

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.compose.runtime.Immutable

/**
 * What another app shared into Ensydo through Android's share sheet (ACTION_SEND, or
 * ACTION_SEND_MULTIPLE for several files): its subject (a page's title), its text, and the files
 * we may read. The core makes the task of it ([ShareTarget]); this only reads the intent.
 */
// @feature:capture.share-target
@Immutable
data class SharedIn(val title: String, val text: String, val files: List<Uri>, val at: Long) {
    companion object {
        /**
         * The share [intent] carries, or null when it's no share (or shares nothing); [ownPackage]'s
         * own files are never taken. The intent is marked handled, so a recreated activity
         * doesn't take it again.
         */
        fun read(intent: Intent?, ownPackage: String, at: Long): SharedIn? {
            if (intent == null || intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return null
            val title = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
            val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
            val files = streams(intent, ownPackage)
            intent.action = Intent.ACTION_MAIN
            if (title.isBlank() && text.isBlank() && files.isEmpty()) return null
            return SharedIn(title, text, files, at)
        }

        /**
         * The files a share carries that we may read: only other apps' content URIs. A file:// URI
         * or one of our own providers would let the sender have us attach one of our private files.
         */
        fun streams(intent: Intent, ownPackage: String): List<Uri> = all(intent).filter { u ->
            // (Without the user in front, `0@…`: Android opens the same provider.)
            val authority = u.authority.orEmpty().substringAfterLast('@')
            u.scheme == ContentResolver.SCHEME_CONTENT && authority.isNotEmpty() &&
                authority != ownPackage && !authority.startsWith("$ownPackage.")
        }

        private fun all(intent: Intent): List<Uri> =
            if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
                val list = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                }
                list.orEmpty().filterNotNull()
            } else {
                val u = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                listOfNotNull(u)
            }
    }
}
