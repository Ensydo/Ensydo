package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import com.ensydo.nativeapp.core.SyncLimit
import com.github.takahirom.roborazzi.captureRoboImage
import com.ensydo.nativeapp.movein.onlyInOldCopy
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The account sheet's body at the phone's 412 dp, light and dark (offline in dark, its other
 * look), and the "Log out anyway?" dialog, against the recorded images in app/screenshots.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountSheetScreenshotTest {
    private fun capture(name: String, view: AccountView, actions: AccountActions = noAccountActions) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // Animations off: the syncing arrows hold still for the picture.
            CompositionLocalProvider(LocalMotion provides Motion(reduced = true)) {
                Box(Modifier.fillMaxWidth().background(LocalColors.current.popover)) { AccountSheetBody(view, actions) }
            }
        }
    }

    // @feature:account.menu
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun light() = capture("account-sheet-light", previewAccount)

    // @feature:account.menu
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun dark() = capture("account-sheet-dark", previewAccount.copy(sync = SyncShown.Offline, theme = ThemeChoice.DARK))

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun syncFailed() = capture("account-sheet-sync-error-light", previewAccount.copy(sync = SyncShown.Error))

    // @feature:sync.status
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun syncing() = capture("account-sheet-syncing-dark", previewAccount.copy(sync = SyncShown.Syncing, theme = ThemeChoice.DARK))

    // @feature:sync.limits
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun limitLight() = capture("account-sheet-limit-light", previewAccount.copy(sync = SyncShown.Error, limit = SyncLimit.Storage))

    // @feature:sync.limits
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun limitDark() = capture("account-sheet-limit-dark", previewAccount.copy(sync = SyncShown.Error, limit = SyncLimit.Writes, theme = ThemeChoice.DARK))

    /** Longer words and a bigger font: the theme's choices go below their name, none is cut. */
    // @feature:account.menu
    @Test
    @Config(qualifiers = "de-w412dp-h915dp-xxhdpi", fontScale = 1.5f)
    fun germanLarge() = capture("account-sheet-de-large", previewAccount)

    // @feature:platform.update
    @Test
    fun newVersionLight() = capture("account-sheet-new-version-light", previewAccount.copy(update = true))

    // @feature:platform.update
    @Test
    fun newVersionDark() = capture("account-sheet-new-version-dark", previewAccount.copy(update = true, theme = ThemeChoice.DARK))

    // @feature:sync.update-required
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun updateLight() = capture("account-sheet-update-light", previewAccount.copy(sync = SyncShown.Error, limit = SyncLimit.Update))

    // @feature:sync.update-required
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun updateDark() = capture("account-sheet-update-dark", previewAccount.copy(sync = SyncShown.Error, limit = SyncLimit.Update, theme = ThemeChoice.DARK))

    /** With Start syncing (`sync.start`), its one way to an account. */
    // @feature:onboarding.local-mode
    // @feature:sync.start
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun localLight() = capture(
        "account-sheet-local-light",
        previewAccount.copy(email = "", server = "", local = true),
        AccountActions({}, {}, {}, {}, {}, {}, onStartSync = {}),
    )

    // @feature:account.logout
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logoutDialog() = captureRoboImage("screenshots/logout-dialog-light.png") {
        EnsydoTheme { LogoutDialog(3, {}, {}) }
    }

    // @feature:account.logout
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun logoutAskDialog() = captureRoboImage("screenshots/logout-ask-light.png") {
        EnsydoTheme { LogoutAskDialog({}, {}) }
    }

    /** The longest it gets: German, large text, a small phone. */
    // @feature:account.logout
    @Test
    @Config(qualifiers = "de-w360dp-h640dp-night-xxhdpi", fontScale = 1.5f)
    fun logoutAskDialogLargeGerman() = captureRoboImage("screenshots/logout-ask-de-large-dark.png") {
        EnsydoTheme { LogoutAskDialog({}, {}) }
    }

    /** With what the update couldn't move, and the longest that gets. */
    // @feature:app.move-in
    @Test
    @Config(qualifiers = "de-w360dp-h640dp-night-xxhdpi", fontScale = 1.5f)
    fun logoutAskDialogWithTheOldAppsRest() = captureRoboImage("screenshots/logout-ask-old-copy-de-large-dark.png") {
        EnsydoTheme { LogoutAskDialog({}, {}, onlyInOldCopy = onlyInOldCopy(3)) }
    }
}
