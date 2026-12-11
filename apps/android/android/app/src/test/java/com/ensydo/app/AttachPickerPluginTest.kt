package com.ensydo.app

import androidx.activity.result.contract.ActivityResultContracts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AttachPickerPluginTest : AppTest() {

    /** "Choose photos or videos" in the paperclip's sheet: the picker must offer both. */
    @Test
    fun thePhotoPickerOffersVideosToo() {
        val request = AttachPickerPlugin.photosRequest()
        assertEquals(ActivityResultContracts.PickVisualMedia.ImageAndVideo, request.mediaType)
        // Where the system picker is missing (old phones), the fallback asks for both types.
        val intent = ActivityResultContracts.PickMultipleVisualMedia().createIntent(c, request)
        val types = intent.getStringArrayExtra(android.content.Intent.EXTRA_MIME_TYPES)?.toList() ?: listOf(intent.type)
        assertTrue("picker asks for $types (${intent.action})", intent.action == android.provider.MediaStore.ACTION_PICK_IMAGES || types.containsAll(listOf("image/*", "video/*")))
    }
}
