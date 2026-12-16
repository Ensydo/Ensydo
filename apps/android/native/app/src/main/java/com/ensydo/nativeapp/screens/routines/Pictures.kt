package com.ensydo.nativeapp.screens.routines

import android.graphics.BitmapFactory
import android.util.Base64
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap

/**
 * People's pictures (`data:` URLs), decoded once each while their screen is parsed, off the main
 * thread ([decode]); a [Face] only looks its picture up, so a month of faces decodes nothing as it
 * draws.
 */
internal object Pictures {
    private val decoded = LruCache<String, ImageBitmap>(32)

    /** Decodes [url] if it isn't yet: call it where the screen is parsed. Returns [url]. */
    fun decode(url: String?): String? {
        if (url == null || decoded.get(url) != null) return url
        val data = url.substringAfter("base64,", "").takeIf { it.isNotEmpty() } ?: return url
        val bytes = runCatching { Base64.decode(data, Base64.DEFAULT) }.getOrNull() ?: return url
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { decoded.put(url, it.asImageBitmap()) }
        return url
    }

    /** [url]'s picture, if [decode] has decoded it. */
    operator fun get(url: String?): ImageBitmap? = url?.let(decoded::get)
}
