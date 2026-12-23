package com.ensydo.app

import android.content.pm.PackageInfo
import android.net.Uri
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ServiceWorkerWebSettings
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowWebView

/** Robolectric has no service workers in its WebView; Capacitor's Bridge only registers a client. */
@Implements(ServiceWorkerController::class)
class NoServiceWorkers {
    companion object {
        @JvmStatic
        @Implementation
        @Suppress("DEPRECATION", "unused")
        fun getInstance(): ServiceWorkerController = object : ServiceWorkerController() {
            override fun getServiceWorkerWebSettings(): ServiceWorkerWebSettings = throw UnsupportedOperationException()
            override fun setServiceWorkerClient(client: ServiceWorkerClient?) = Unit
        }
    }
}

/** What the app's WebView goes to itself: its own pages, never a file it only fetches. */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [NoServiceWorkers::class])
class NavigationTest : AppTest() {

    @Test
    fun theAppsWindowStaysOnItsOwnPages() {
        // Capacitor reads the WebView's version at the start.
        ShadowWebView.setCurrentWebViewPackage(PackageInfo().apply { packageName = "com.google.android.webview"; versionName = "140.0" })
        val bridge = Robolectric.buildActivity(MainActivity::class.java).create().get().bridge
        ShadowLooper.idleMainLooper()
        // `launchIntent`: true keeps the WebView from going there.
        for (path in listOf("/_capacitor_file_/data/x.html", "/_capacitor_content_/some.app/x")) {
            assertTrue(path, bridge.launchIntent(Uri.parse("https://localhost$path")))
        }
        assertFalse(bridge.launchIntent(Uri.parse("https://localhost/inbox")))
    }
}
