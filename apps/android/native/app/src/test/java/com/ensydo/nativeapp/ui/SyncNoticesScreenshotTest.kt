package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.core.SyncLimit
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A new device's first sync in a page's place, and the sync limit's banner under a page's title,
 * at the phone's 412 dp, light and dark, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SyncNoticesScreenshotTest {
    private fun capture(name: String, content: @Composable () -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // Animations off: the spinner holds still for the picture.
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxSize().background(LocalColors.current.background)) { content() }
            }
        }
    }

    // @feature:sync.first-sync
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun firstSyncLight() = capture("first-sync-light") {
        FirstSync(FirstSyncView(1234, still = false, sync = SyncShown.Syncing), {}, Modifier.fillMaxSize())
    }

    // @feature:sync.first-sync
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun firstSyncOfflineDark() = capture("first-sync-offline-dark") {
        FirstSync(FirstSyncView(0, still = false, sync = SyncShown.Offline), {}, Modifier.fillMaxSize())
    }

    // @feature:sync.first-sync
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun firstSyncStillDark() = capture("first-sync-still-dark") {
        FirstSync(FirstSyncView(56, still = true, sync = SyncShown.Syncing), {}, Modifier.fillMaxSize())
    }

    // @feature:sync.limits
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun limitBannerLight() = capture("sync-banner-shared-storage-light") {
        SyncBanner(SyncNoticeView(SyncLimit.SharedStorage) {}, Modifier.fillMaxWidth().padding(8.dp))
    }

    // @feature:sync.update-required
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun updateBannerDark() = capture("sync-banner-update-dark") {
        SyncBanner(SyncNoticeView(SyncLimit.Update) {}, Modifier.fillMaxWidth().padding(8.dp))
    }
}
