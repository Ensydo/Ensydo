package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RouteScope
import com.ensydo.nativeapp.ui.AppearanceStore
import com.ensydo.nativeapp.ui.account.AccountSettingsSection
import com.ensydo.nativeapp.ui.account.DeleteAccountSheet

/** The settings routes, registered with App.kt's Destination ([RouteScope]). */
fun RouteScope.settingsRoutes() {
    on<Route.Settings> {
        // One visit to Settings: the Account section asks the core once (accountSettingsShown).
        DisposableEffect(Unit) { onDispose { vm.accountSettingsLeft() } }
        SettingsScreen(
            AppearanceStore.of(LocalContext.current),
            synced,
            ui,
            // @feature:account.change-password
            // @feature:account.email-confirm
            // @feature:account.logout-others
            // @feature:account.privacy-note
            // @feature:account.delete
            // @feature:account.safety-code
            account = state.session?.let { session ->
                {
                    AccountSettingsSection(
                        state.accountSettings,
                        session.email,
                        vm::accountSettingsShown,
                        vm::accountFormOpened,
                        vm::sendEmailCode,
                        vm::confirmEmail,
                        vm::changePassword,
                        // @feature:account.logout-others
                        onLogOutDevice = vm::logOutDevice,
                        onLogOutOthers = vm::logOutOtherDevices,
                        onPrivacyOpened = vm::privacyOpened,
                        // @feature:account.delete
                        deleteSheet = { close ->
                            DeleteAccountSheet(vm.screens, state.accountSettings, vm::deleteAccount, onCancel = close)
                        },
                    )
                }
            },
        )
    }
}

