package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.movein.OnlyInOldCopy
import com.ensydo.nativeapp.movein.onlyInOldCopy
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.lucide.CircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.CloudCheck
import com.ensydo.nativeapp.ui.lucide.CloudOff
import com.ensydo.nativeapp.ui.lucide.Globe
import com.ensydo.nativeapp.ui.lucide.LogOut
import com.ensydo.nativeapp.ui.lucide.MessageSquareText
import com.ensydo.nativeapp.ui.lucide.RefreshCw
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.lucide.SunMoon
import com.ensydo.nativeapp.ui.lucide.Smartphone
import com.ensydo.nativeapp.ui.lucide.Sparkles
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.howLongAgo

/** Where the account's sync stands, as the web's account card says it. */
enum class SyncShown { Synced, Syncing, Offline, Error }

/**
 * The sync engine's status (`idle`, `syncing`, `error`) and error as the card's four. Offline as
 * the web's sync loop tells it: no network or a timeout (the transport's `offline`), a locked
 * engine, or the server failing for now (5xx); any other failure is an error.
 */
internal fun syncShown(status: String, error: String?): SyncShown = when {
    status == "syncing" -> SyncShown.Syncing
    status == "error" && (error == "offline" || error == "Locked" || error?.let(SERVER_DOWN::containsMatchIn) == true) -> SyncShown.Offline
    status == "error" -> SyncShown.Error
    else -> SyncShown.Synced
}

/** A 5xx answer: the engine's message (`HTTP 503`, `HTTP 502 code`) or an account call's code (`http_502`). */
private val SERVER_DOWN = Regex("^(HTTP |http_)5\\d\\d\\b")

/** Browse's dot (the web's browse-sync-dot): sync failed, not offline; never for this device only. */
internal fun syncFailed(local: Boolean, status: String, error: String?) = !local && syncShown(status, error) == SyncShown.Error

/**
 * What the account sheet shows: the account, where its sync stands and the theme. Taken from the
 * app's state as it is ([of]); nothing here is worked out from the data. [limit]: the server's
 * limit the last sync ran into, or its refusal of this version (the app's `syncLimit`).
 */
@Immutable
data class AccountView(
    val email: String,
    val server: String,
    val sync: SyncShown,
    val theme: String,
    val limit: SyncLimit? = null,
    /** A profile on this device only (`onboarding.local-mode`): no account, no sync, nothing to log out of. */
    val local: Boolean = false,
    /** The team replied to the user's feedback, not seen yet: Settings says so. */
    val reply: Boolean = false,
    /** The user's circle as their profile has it (Browse's `me`); null: the email's letter. */
    val avatar: CardAssignee? = null,
    /** A newer version of the app is there ([AccountActions.onUpdate] gets it). */
    val update: Boolean = false,
    /** A profile's tasks that go into this account once it's online (`sync.local-tasks-choice`): their count; null: none wait. */
    val waiting: Long? = null,
    /** A moved profile's attachments not in this account yet (`sync.start`): they go up on their own. */
    val waitingFiles: Int = 0,
    /** A Start syncing's kept tasks that can't be read (`sync.start`): true for good, false for now; null: none. */
    val unreadable: Boolean? = null,
    /** How long ago a sync last worked here; null: not known (none yet). */
    val synced: LastSynced? = null,
) {
    companion object {
        /** The sync engine's status (`idle`, `syncing`, `error`) and error (`offline`) as the card's four. */
        fun of(email: String, server: String, status: String, error: String?, theme: String, limit: SyncLimit? = null) = AccountView(
            email,
            server.substringAfter("://").trimEnd('/'),
            syncShown(status, error),
            theme,
            limit,
        )
    }
}

/** How long ago a sync last worked: [ago] as the core counts it (null: just now); not [counted] yet: nothing is said. */
@Immutable
data class LastSynced(val ago: Ago?, val counted: Boolean = true)

/** How long ago [at] was (ms), as the core counts it, kept up while it's on screen; null: [at] isn't known. */
@Composable
internal fun lastSynced(at: Long?): LastSynced? {
    var said by remember { mutableStateOf(LastSynced(null, counted = false)) }
    // (A sync that ends meanwhile counts from its own time; until then the last words stay.)
    LaunchedEffect(at) {
        while (at != null) {
            said = withContext(Dispatchers.Default) {
                LastSynced(rust { howLongAgo(at, System.currentTimeMillis()) }?.let { Ago.parse(JSONObject(it)) })
            }
            delay(30_000)
        }
    }
    return said.takeIf { at != null }
}

/** How long a changed sync state is read out for; shorter than the age is counted again. */
private const val SAID_MS = 5_000L

/** The account sheet's taps. */
@Immutable
class AccountActions(
    val onTheme: (String) -> Unit,
    val onSync: () -> Unit,
    val onSettings: () -> Unit,
    val onHelp: () -> Unit,
    val onSite: () -> Unit,
    val onLogout: () -> Unit,
    /** Update: a newer version that's offered, or a sync the server refused for this version (`store/AppUpdate.kt`). */
    val onUpdate: () -> Unit = {},
    /** Start syncing, for a profile on this device only (`sync.start`). */
    val onStartSync: (() -> Unit)? = null,
    /** Send feedback, over the view that's open. */
    val onFeedback: () -> Unit = {},
    /** Your feedback, where a reply waits. */
    val onReplies: () -> Unit = {},
)

/**
 * The account menu, as the web's phone sheet (AccountSheet, `lib/account-menu.ts`): the account
 * and its sync, Sync now, the theme; Settings; Send feedback, Help & tips and the website; Log out. Get the apps
 * is left out, as the web leaves it out inside an app.
 */
// @feature:account.menu
@Composable
fun AccountSheetBody(view: AccountView, actions: AccountActions, start: @Composable () -> Unit = {}) {
    val c = LocalColors.current
    // Scrolls where the sheet doesn't fit: a phone on its side, a split screen, large text.
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 12.dp).testTag("account-sheet")) {
        // The account: its letter, email and server.
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            val avatar = view.avatar?.takeUnless { view.local }
            if (avatar != null) {
                Box(Modifier.testTag("account-avatar")) { PersonAvatar(avatar, 40.dp, Type.rowSemibold) }
            } else {
                Box(Modifier.size(40.dp).background(c.primary, CircleShape), contentAlignment = Alignment.Center) {
                    if (view.local) Ico(LucidePaths.Smartphone, c.onPrimary, size = 18.dp)
                    else Txt(view.email.take(1).uppercase().ifEmpty { "?" }, Type.rowSemibold, c.onPrimary)
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                if (view.local) {
                    // @feature:onboarding.local-mode
                    Txt(stringResource(R.string.local_this_device), Type.rowSemibold, c.foreground, maxLines = atLarge())
                    Row(Modifier.testTag("account-local"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Ico(LucidePaths.Smartphone, c.mutedForeground, size = 14.dp)
                        Txt(stringResource(R.string.local_only_here), Type.xs, c.mutedForeground, maxLines = atLarge())
                    }
                } else {
                    Txt(view.email, Type.rowSemibold, c.foreground, Modifier.testTag("account-email"), maxLines = atLarge())
                    if (view.server.isNotEmpty()) Txt(view.server, Type.xs, c.mutedForeground, maxLines = atLarge())
                }
            }
        }
        // Where its sync stands, and Sync now (the web's card). A limit says which, and that the
        // changes stay here (the web's sync-limit banner, a problem's: its warning sign in red).
        val (head, detail) = view.limit?.words() ?: when (view.sync) {
            SyncShown.Synced -> R.string.account_synced_head to R.string.account_synced_detail
            SyncShown.Syncing -> R.string.sync_syncing to R.string.account_syncing_detail
            SyncShown.Offline -> R.string.sync_offline to R.string.account_offline_detail
            SyncShown.Error -> R.string.account_error_head to R.string.account_error_detail
        }
        // @feature:sync.status
        // @feature:sync.limits
        val bad = view.sync == SyncShown.Offline || view.sync == SyncShown.Error || view.limit != null
        val syncNow = stringResource(R.string.sync_now)
        if (view.local) {
            // Nothing syncs: no sync line, but the way to start.
            // @feature:sync.start
            actions.onStartSync?.let { MenuRow(LucidePaths.RefreshCw, stringResource(R.string.sync_start), tag = "start-syncing", onClick = it) }
        } else if (!bad) {
            // All well: one quiet line with Sync now as an icon, inert while a sync runs.
            Row(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp).testTag("account-sync"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                SyncIcon(view.sync, 14.dp)
                val synced = view.synced
                // Said as the state changes (syncing, synced), not each minute as the age moves on.
                var quiet by remember(view.sync) { mutableStateOf(false) }
                LaunchedEffect(view.sync) {
                    delay(SAID_MS)
                    quiet = true
                }
                Txt(
                    when {
                        view.sync != SyncShown.Synced -> stringResource(head)
                        synced?.counted == false -> ""
                        synced != null -> stringResource(R.string.account_last_synced, timeAgo(synced.ago))
                        else -> stringResource(detail)
                    },
                    Type.xs,
                    c.mutedForeground,
                    Modifier.weight(1f).then(if (quiet) Modifier else Modifier.announced()).testTag("account-sync-text"),
                    maxLines = atLarge(),
                )
                IconButton(
                    onClick = actions.onSync,
                    enabled = view.sync != SyncShown.Syncing,
                    modifier = Modifier.testTag("account-sync-now").semantics { contentDescription = syncNow },
                ) {
                    // Android takes a disabled button out of the taps; the web keeps it focusable (eFQ3y4eN) and dims it, as here.
                    val ink = if (view.sync == SyncShown.Syncing) c.mutedForeground.copy(alpha = 0.5f) else c.mutedForeground
                    Ico(LucidePaths.RefreshCw, ink, size = 14.dp)
                }
            }
        } else {
            // Offline or failed: a red card that says why, with Sync now to try again.
            Row(
                Modifier.fillMaxWidth().padding(vertical = 4.dp)
                    .background(c.destructiveSoft, RoundedCornerShape(Radii.radiusControl))
                    .padding(12.dp)
                    .testTag("account-sync"),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                // A limit is a problem whatever the sync's state: the warning sign, while its retries run too.
                SyncIcon(if (view.limit != null) SyncShown.Error else view.sync, 18.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    // Whole sentences: all of them, on as many lines as they take (German's are longer).
                    Txt(
                        stringResource(head),
                        Type.meta.copy(fontWeight = FontWeights.fontSemibold),
                        c.foreground,
                        Modifier.announced().testTag("account-sync-text"),
                        maxLines = Int.MAX_VALUE,
                    )
                    Txt(stringResource(detail), Type.xs, c.mutedForeground, maxLines = Int.MAX_VALUE)
                    // The web's xs button, without an outline: lighter than the red card it lies on, in both themes.
                    // Too old for the server: Update instead of Sync now, which can't get through
                    // until the app is newer (the web's update-now.ts).
                    // @feature:sync.update-required
                    val update = view.limit == SyncLimit.Update
                    val shape = RoundedCornerShape(Radii.radiusControl)
                    PressBox(
                        onClick = if (update) actions.onUpdate else actions.onSync,
                        modifier = Modifier.padding(top = 6.dp).heightIn(min = ControlsTouch.controlXs)
                            .testTag(if (update) "sync-update" else "account-sync-now"),
                        shape = shape,
                        fill = if (c.dark) c.fillQuiet else c.background,
                    ) {
                        Txt(
                            if (update) stringResource(R.string.update_app_short) else syncNow,
                            Type.xs.copy(fontWeight = FontWeights.fontMedium),
                            c.foreground,
                            Modifier.padding(horizontal = 10.dp),
                        )
                    }
                }
            }
        }
        // @feature:platform.update
        if (view.update) UpdateRow(actions.onUpdate)
        // A profile's tasks that wait for the network to go into the account: said here, quietly,
        // never over the app (the question's Not now, or a quiet Add that was offline).
        // @feature:sync.local-tasks-choice
        view.waiting?.let { n ->
            Row(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 4.dp).testTag("account-local-waiting"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Ico(LucidePaths.Smartphone, c.mutedForeground, size = 14.dp)
                Txt(
                    if (n > 0) pluralStringResource(R.plurals.local_waiting, n.toInt(), n.toInt()) else stringResource(R.string.local_waiting_lists),
                    Type.xs,
                    c.mutedForeground,
                    Modifier.weight(1f),
                    maxLines = Int.MAX_VALUE,
                )
            }
        }
        // @feature:sync.start
        if (view.waitingFiles > 0) {
            Row(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 4.dp).testTag("account-local-files"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Ico(LucidePaths.Smartphone, c.mutedForeground, size = 14.dp)
                Txt(stringResource(R.string.local_files_left, view.waitingFiles), Type.xs, c.mutedForeground, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
            }
        }
        // Kept tasks of a Start syncing that can't be read: said here too, quietly (on the start
        // screen once signed out, with their Delete).
        // @feature:sync.start
        view.unreadable?.let { broken ->
            Row(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 4.dp).testTag("account-local-unreadable"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Ico(LucidePaths.Smartphone, c.mutedForeground, size = 14.dp)
                Txt(
                    stringResource(if (broken) R.string.start_move_broken_account else R.string.start_move_unreadable_account),
                    Type.xs,
                    c.mutedForeground,
                    Modifier.weight(1f),
                    maxLines = Int.MAX_VALUE,
                )
            }
        }
        // The theme: beside its name, or below it where large letters need the whole width.
        val pick: @Composable () -> Unit = {
            Choice(ThemeChoice.all, view.theme, "theme", label = { t ->
                stringResource(
                    when (t) {
                        ThemeChoice.LIGHT -> R.string.theme_light
                        ThemeChoice.DARK -> R.string.theme_dark
                        else -> R.string.theme_system
                    },
                )
            }, onPick = actions.onTheme)
        }
        if (LocalDensity.current.fontScale >= LARGE_FONT) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Ico(LucidePaths.SunMoon, c.mutedForeground, 18.dp)
                    Txt(stringResource(R.string.settings_theme), Type.row, c.foreground)
                }
                pick()
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // The web's AccountCard: the sun-moon, muted in the sheet.
                Ico(LucidePaths.SunMoon, c.mutedForeground, 18.dp)
                Txt(stringResource(R.string.settings_theme), Type.row, c.foreground)
                Box(Modifier.weight(1f)) { pick() }
            }
        }
        GroupGap()
        // @feature:onboarding.get-started
        start()
        MenuRow(LucidePaths.Settings, stringResource(R.string.settings_title), tag = "open-settings", sub = if (view.reply) stringResource(R.string.feedback_new_reply) else null, subTag = "settings-reply", onClick = actions.onSettings)
        GroupGap()
        // @feature:feedback.send
        // @feature:feedback.thread
        if (view.reply) MenuRow(LucidePaths.MessageSquareText, stringResource(R.string.feedback_yours), tag = "menu-feedback", dot = true, onClick = actions.onReplies)
        else MenuRow(LucidePaths.MessageSquareText, stringResource(R.string.feedback_send), tag = "menu-feedback", onClick = actions.onFeedback)
        MenuRow(LucidePaths.CircleQuestionMark, stringResource(R.string.menu_help), tag = "menu-help", onClick = actions.onHelp)
        MenuRow(LucidePaths.Globe, stringResource(R.string.app_menu_site), tag = "app-menu-site", onClick = actions.onSite)
        // @feature:account.logout
        if (!view.local) GroupGap()
        if (!view.local) MenuRow(LucidePaths.LogOut, stringResource(R.string.action_logout), tag = "logout", onClick = actions.onLogout)
    }
}

/** A newer version of the app, with Update (the web's row in AccountCard.svelte). */
@Composable
private fun UpdateRow(onUpdate: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusControl)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp).background(c.primary.copy(alpha = 0.1f), shape)
            .padding(start = 10.dp, end = 8.dp, top = 8.dp, bottom = 8.dp).testTag("update-row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Ico(LucidePaths.Sparkles, c.primaryText, size = 16.dp)
        Txt(stringResource(R.string.update_ready), Type.meta.copy(fontWeight = FontWeights.fontSemibold), c.primaryText, Modifier.weight(1f))
        PressBox(
            onClick = onUpdate,
            modifier = Modifier.heightIn(min = ControlsTouch.controlXs).border(1.dp, c.primary.copy(alpha = 0.4f), shape).testTag("update-run"),
            shape = shape,
        ) {
            Txt(stringResource(R.string.update_app_short), Type.xs.copy(fontWeight = FontWeights.fontMedium), c.primaryText, Modifier.padding(horizontal = 10.dp))
        }
    }
}

/**
 * Where sync stands as an icon (the web's SyncIcon.svelte): a cloud with a check, arrows turning
 * while it syncs (still when Animations are off), and red for offline or a failed sync.
 */
@Composable
internal fun SyncIcon(sync: SyncShown, size: Dp, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val m = modifier.testTag("sync-icon-${sync.name.lowercase()}")
    when (sync) {
        SyncShown.Synced -> Ico(LucidePaths.CloudCheck, c.mutedForeground, size = size, modifier = m)
        SyncShown.Offline -> Ico(LucidePaths.CloudOff, c.destructive, size = size, modifier = m)
        SyncShown.Error -> Ico(LucidePaths.TriangleAlert, c.destructive, size = size, modifier = m)
        SyncShown.Syncing -> {
            val turn = if (LocalMotion.current.reduced) {
                0f
            } else {
                val t = rememberInfiniteTransition(label = "sync")
                t.animateFloat(0f, 360f, infiniteRepeatable(tween(SPIN_MS, easing = LinearEasing)), label = "turn").value
            }
            Ico(LucidePaths.RefreshCw, c.mutedForeground, size = size, modifier = m.graphicsLayer { rotationZ = turn })
        }
    }
}

/** One turn of the syncing arrows: the web's `animate-spin` (Tailwind's 1 s linear turn), which has no motion token either. */
private const val SPIN_MS = 1000

/** Space between the sheet's groups: no lines (docs/design.md). */
@Composable
private fun GroupGap() {
    Spacer(Modifier.height(10.dp))
}

/** "Log out?", asked before anything happens: what goes from this phone, and what's nowhere else. */
// @feature:account.logout
@Composable
fun LogoutAskDialog(onLogout: () -> Unit, onCancel: () -> Unit, onlyInOldCopy: OnlyInOldCopy = onlyInOldCopy()) = LogoutAlert(
    tag = "logout-ask",
    title = stringResource(R.string.logout_ask_title),
    // Always said: the core's sync doesn't send these, and its count of unsynced changes leaves them
    // out (comments typed before the last start are only in its store).
    text = listOfNotNull(stringResource(R.string.logout_ask_text), stringResource(R.string.logout_ask_only_here), onlyInOldCopy.text).joinToString("\n\n"),
    onLogout = onLogout,
    onCancel = onCancel,
    ready = onlyInOldCopy.known,
)

/** "Log out anyway?": [count] changes haven't reached the server (the web's LogoutDialog). */
// @feature:account.logout
@Composable
fun LogoutDialog(count: Int, onLogout: () -> Unit, onCancel: () -> Unit) = LogoutAlert(
    tag = "logout",
    title = stringResource(R.string.logout_title),
    text = pluralStringResource(R.plurals.logout_unsynced, count, count),
    onLogout = onLogout,
    onCancel = onCancel,
)

/** A log-out's question; Back, a tap beside it and Cancel leave everything as it is. [ready]: [text] is all there is to say. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun LogoutAlert(tag: String, title: String, text: String, onLogout: () -> Unit, onCancel: () -> Unit, ready: Boolean = true) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        // A window of its own: the root's testTagsAsResourceId doesn't reach it (the smoke run finds
        // its buttons by tag).
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("$tag-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(title) },
        text = { DialogText(text) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("$tag-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onLogout, modifier = Modifier.testTag("$tag-confirm"), enabled = ready) {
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
