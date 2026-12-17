package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.CircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.Globe
import com.ensydo.nativeapp.ui.lucide.LogOut
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Settings

/** Where the account's sync stands, as the web's account card says it. */
enum class SyncShown { Synced, Syncing, Offline, Error }

/**
 * What the account sheet shows: the account, where its sync stands and the theme. Taken from the
 * app's state as it is ([of]); nothing here is worked out from the data.
 */
@Immutable
data class AccountView(val email: String, val server: String, val sync: SyncShown, val theme: String) {
    companion object {
        /** The sync engine's status (`idle`, `syncing`, `error`) and error (`offline`) as the card's four. */
        fun of(email: String, server: String, status: String, error: String?, theme: String) = AccountView(
            email,
            server.substringAfter("://").trimEnd('/'),
            when {
                status == "syncing" -> SyncShown.Syncing
                status == "error" && error == "offline" -> SyncShown.Offline
                status == "error" -> SyncShown.Error
                else -> SyncShown.Synced
            },
            theme,
        )
    }
}

/** The account sheet's taps. */
@Immutable
class AccountActions(
    val onTheme: (String) -> Unit,
    val onSync: () -> Unit,
    val onSettings: () -> Unit,
    val onHelp: () -> Unit,
    val onSite: () -> Unit,
    val onLogout: () -> Unit,
)

/**
 * The account menu, as the web's phone sheet (AccountSheet, `lib/account-menu.ts`): the account
 * and its sync, Sync now, the theme; Settings; Help & tips and the website; Log out. Get the apps
 * is left out, as the web leaves it out inside an app.
 */
// @feature:account.menu
@Composable
fun AccountSheetBody(view: AccountView, actions: AccountActions) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 12.dp).testTag("account-sheet")) {
        // The account: its letter, email and server.
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).background(c.primary, CircleShape), contentAlignment = Alignment.Center) {
                Txt(view.email.take(1).uppercase().ifEmpty { "?" }, Type.rowSemibold, c.onPrimary)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Txt(view.email, Type.rowSemibold, c.foreground, Modifier.testTag("account-email"))
                if (view.server.isNotEmpty()) Txt(view.server, Type.xs, c.mutedForeground)
            }
        }
        // Where its sync stands, and Sync now (the web's card).
        val (head, detail) = when (view.sync) {
            SyncShown.Synced -> R.string.account_synced_head to R.string.account_synced_detail
            SyncShown.Syncing -> R.string.sync_syncing to R.string.account_syncing_detail
            SyncShown.Offline -> R.string.sync_offline to R.string.account_offline_detail
            SyncShown.Error -> R.string.account_error_head to R.string.account_error_detail
        }
        val bad = view.sync == SyncShown.Offline || view.sync == SyncShown.Error
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp).testTag("account-sync")) {
            Txt(stringResource(head), Type.row, if (bad) c.destructive else c.foreground)
            Txt(stringResource(detail), Type.xs, c.mutedForeground)
        }
        MenuRow(LucidePaths.RefreshCw, stringResource(R.string.sync_now), tag = "account-sync-now", onClick = actions.onSync)
        // The theme.
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Txt(stringResource(R.string.settings_theme), Type.row, c.foreground)
            SingleChoiceSegmentedButtonRow(Modifier.weight(1f)) {
                ThemeChoice.all.forEachIndexed { i, t ->
                    SegmentedButton(
                        selected = view.theme == t,
                        onClick = { actions.onTheme(t) },
                        shape = SegmentedButtonDefaults.itemShape(i, ThemeChoice.all.size),
                        modifier = Modifier.testTag("theme-$t"),
                        icon = {},
                    ) {
                        Text(
                            stringResource(
                                when (t) {
                                    ThemeChoice.LIGHT -> R.string.theme_light
                                    ThemeChoice.DARK -> R.string.theme_dark
                                    else -> R.string.theme_system
                                },
                            ),
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        GroupGap()
        MenuRow(LucidePaths.Settings, stringResource(R.string.settings_title), tag = "open-settings", onClick = actions.onSettings)
        GroupGap()
        MenuRow(LucidePaths.CircleQuestionMark, stringResource(R.string.menu_help), tag = "menu-help", onClick = actions.onHelp)
        MenuRow(LucidePaths.Globe, stringResource(R.string.app_menu_site), tag = "app-menu-site", onClick = actions.onSite)
        GroupGap()
        // @feature:account.logout
        MenuRow(LucidePaths.LogOut, stringResource(R.string.action_logout), tag = "logout", ink = c.mutedForeground, onClick = actions.onLogout)
    }
}

/** Space between the sheet's groups: no lines (docs/design.md). */
@Composable
private fun GroupGap() {
    Spacer(Modifier.height(10.dp))
}

/** "Log out anyway?": [count] changes haven't reached the server (the web's LogoutDialog). */
// @feature:account.logout
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun LogoutDialog(count: Int, onLogout: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it (the smoke run finds
        // its buttons by tag).
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("logout-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.logout_title)) },
        text = { Text(pluralStringResource(R.plurals.logout_unsynced, count, count)) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("logout-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onLogout, modifier = Modifier.testTag("logout-confirm")) {
                Text(stringResource(R.string.action_logout), color = c.destructive)
            }
        },
    )
}

internal val previewAccount = AccountView("ada@example.com", "app.ensydo.com", SyncShown.Synced, ThemeChoice.SYSTEM)
internal val noAccountActions = AccountActions({}, {}, {}, {}, {}, {})

@Preview(widthDp = 412)
@Composable
private fun AccountSheetPreview() {
    EnsydoTheme { Box(Modifier.background(LocalColors.current.popover)) { AccountSheetBody(previewAccount, noAccountActions) } }
}

@Preview(widthDp = 412, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AccountSheetDarkPreview() {
    EnsydoTheme { Box(Modifier.background(LocalColors.current.popover)) { AccountSheetBody(previewAccount.copy(sync = SyncShown.Offline), noAccountActions) } }
}
