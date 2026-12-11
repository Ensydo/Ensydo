package com.ensydo.app

import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The browser's redirects into the app (AndroidManifest.xml): the login's, and no other host of
 * the app's scheme. Without the intent filter the browser has nowhere to send the code.
 */
@RunWith(RobolectricTestRunner::class)
class RedirectsTest : AppTest() {

    private fun handlers(url: String) =
        c.packageManager.queryIntentActivities(
            Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE),
            0,
        ).map { it.activityInfo.name }

    @Test
    fun loginComesBackAndOtherHostsDont() {
        assertEquals(listOf(MainActivity::class.java.name), handlers("com.ensydo.app://auth?code=c&state=s"))
        assertTrue(handlers("com.ensydo.app://ms-import?code=c").isEmpty())
    }
}
