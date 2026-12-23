package com.ensydo.nativeapp.screens.settings

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream

/**
 * `avatar.ts` `shrinkAvatar`: a picture the user picked as a small square WebP `data:` URL for
 * their profile, cropped to the middle, no longer than the core takes (`MAX_AVATAR_LENGTH`). The
 * shell's part (decoding and encoding images is the platform's); the core checks what it's
 * given. Off the main thread.
 */
internal object AvatarPicture {
    /** Avatars are stored this big (square, in pixels): enough for a 2x screen at 64 dp. */
    const val SIZE = 128

    /** schema.ts `MAX_AVATAR_LENGTH`. */
    const val MAX_LENGTH = 90_000

    /** The picture at [uri], or null when it can't be read or won't fit. */
    fun shrink(resolver: ContentResolver, uri: Uri): String? = runCatching { decode(resolver, uri)?.let(::shrink) }.getOrNull()

    /** [bitmap] as the profile's picture, or null when even the lowest quality is too long. */
    fun shrink(bitmap: Bitmap): String? {
        val side = minOf(bitmap.width, bitmap.height)
        if (side <= 0) return null
        val square = Bitmap.createBitmap(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side)
        val small = Bitmap.createScaledBitmap(square, SIZE, SIZE, true)
        for (quality in intArrayOf(85, 70, 50)) {
            val out = ByteArrayOutputStream()
            small.compress(webp(), quality, out)
            val url = "data:image/webp;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            if (url.length <= MAX_LENGTH) return url
        }
        return null
    }

    @Suppress("DEPRECATION")
    private fun webp(): Bitmap.CompressFormat =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP

    /** The picture, turned as it was taken, read no bigger than it needs to be ([sample]: every how manyth pixel). */
    internal fun decode(resolver: ContentResolver, uri: Uri, sample: (width: Int, height: Int) -> Int = ::sample): Bitmap? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                decoder.setTargetSampleSize(sample(info.size.width, info.size.height))
            }
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val options = BitmapFactory.Options().apply { inSampleSize = sample(bounds.outWidth, bounds.outHeight) }
        val bitmap = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) } ?: return null
        // BitmapFactory doesn't turn it as the camera held it (ImageDecoder does): the EXIF
        // orientation does it here. Only the pixels go on; the WebP carries no metadata.
        val exif = resolver.openInputStream(uri)?.use { ExifInterface(it) }
        val orientation = exif?.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        return oriented(bitmap, orientation ?: ExifInterface.ORIENTATION_NORMAL)
    }

    /** [bitmap] turned and mirrored as EXIF [orientation] says. */
    internal fun oriented(bitmap: Bitmap, orientation: Int): Bitmap {
        val m = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> m.setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.setScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { m.setRotate(90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> m.setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { m.setRotate(-90f); m.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> m.setRotate(-90f)
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, m, true)
    }

    /** The largest power of two that keeps the shorter side at least twice [SIZE]. */
    private fun sample(width: Int, height: Int): Int {
        var n = 1
        while (minOf(width, height) / (n * 2) >= SIZE * 2) n *= 2
        return n
    }
}
