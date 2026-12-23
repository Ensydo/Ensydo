package com.ensydo.nativeapp.drawing

import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The drawing editor's WebView is locked in: the page the build made for it, and nothing else. */
// @feature:attachments.drawing
@RunWith(RobolectricTestRunner::class)
class DrawingPageTest {
    private val app = ApplicationProvider.getApplicationContext<Context>()

    private fun get(url: String, method: String = "GET") = DrawingPage.answer(app.assets, method, Uri.parse(url))

    /** Every file of the built page, by path. */
    private fun files(dir: String = "drawing"): List<String> = app.assets.list(dir)!!.flatMap { name ->
        val path = "$dir/$name"
        if (app.assets.list(path)!!.isEmpty()) listOf(path.removePrefix("drawing/")) else files(path)
    }

    @Test
    fun everyFileOfTheBuiltPageIsServedWithItsType() {
        val all = files()
        assertTrue("index.html" in all)
        assertTrue(all.any { it.endsWith(".js") } && all.any { it.endsWith(".css") } && all.any { it.endsWith(".woff2") })
        all.forEach { f ->
            val r = get("${DrawingPage.ORIGIN}/$f")
            assertEquals(f, 200, r.statusCode)
            r.data.close()
        }
        assertEquals("text/html", get("${DrawingPage.ORIGIN}/index.html").mimeType)
        assertEquals("text/javascript", get("${DrawingPage.ORIGIN}/${all.first { it.endsWith(".js") }}").mimeType)
    }

    @Test
    fun nothingElseIsServed() {
        listOf(
            "http://drawing.ensydo.invalid/index.html",
            "https://drawing.ensydo.invalid:8443/index.html",
            "https://me@drawing.ensydo.invalid/index.html",
            "https://app.ensydo.com/index.html",
            "https://example.com/a.js",
            "file:///android_asset/drawing/index.html",
            "content://com.ensydo.nativeapp.files/taken/index.html",
            "${DrawingPage.ORIGIN}/",
            "${DrawingPage.ORIGIN}/../diagram/index.html",
            "${DrawingPage.ORIGIN}/%2e%2e/diagram/index.html",
            "${DrawingPage.ORIGIN}/a/../../diagram/diagram.js",
            "${DrawingPage.ORIGIN}//index.html",
            "${DrawingPage.ORIGIN}/index.html%00.js",
            "${DrawingPage.ORIGIN}/index.txt",
        ).forEach { assertEquals(it, 403, get(it).statusCode) }
        assertEquals(403, get("${DrawingPage.ORIGIN}/index.html", "POST").statusCode)
        assertEquals(404, get("${DrawingPage.ORIGIN}/none.js").statusCode)
    }

    @Test
    fun theWebViewHasNoNetworkFilesOrStorage() {
        val session = DrawingSession(false, CoroutineScope(Dispatchers.Unconfined), { null }, {})
        val page = DrawingPage(app, session, "en", dark = false)
        with(page.view.settings) {
            assertTrue(blockNetworkLoads)
            assertFalse(allowFileAccess)
            assertFalse(allowContentAccess)
            assertFalse(allowFileAccessFromFileURLs)
            assertFalse(allowUniversalAccessFromFileURLs)
            assertFalse(domStorageEnabled)
            assertFalse(javaScriptCanOpenWindowsAutomatically)
        }
        val shadow = shadowOf(page.view)
        assertEquals("${DrawingPage.ORIGIN}/index.html", shadow.lastLoadedUrl)
        // Its console, which could quote the drawing, never reaches the log.
        assertTrue(shadow.webChromeClient.onConsoleMessage(null))
        page.destroy()
        assertTrue(shadow.wasDestroyCalled())
        assertTrue(page.over)
    }

    /** With no size said, its parent gives it WRAP_CONTENT, and Chromium lays the page out 0 high: a blank editor. */
    @Test
    fun thePageFillsItsPlace() {
        val page = DrawingPage(app, DrawingSession(false, CoroutineScope(Dispatchers.Unconfined), { null }, {}), "en", dark = false)
        // As Compose's AndroidView adds it; again after a rotation.
        repeat(2) {
            ViewGroupHolder(app).addView(page.attach(app))
            assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, page.view.layoutParams.width)
            assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, page.view.layoutParams.height)
        }
        page.destroy()
    }

    private class ViewGroupHolder(context: Context) : ViewGroup(context) {
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit
    }
}
