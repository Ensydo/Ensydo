package com.ensydo.nativeapp.screens.share

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.list.PrefsListStore
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.currentRowWords
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.menuItemColors
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

/** How long a new link works, in days (null: never): the web's choices, 30 first chosen. */
private val EXPIRIES = listOf(1, 7, 30, null)
private val LAYOUTS = listOf("list", "board")

/**
 * "Anyone with the link" in list [listId]'s Share sheet (ShareLink.svelte): a live read-only
 * link, one per list, its owner's. [name] and [people] word the turn-off question; [look] is
 * how this device shows the list (what a new link shows, until picked).
 */
// @feature:share.view-link
@Composable
fun ShareLink(screens: ScreenSource, listId: String, name: String, people: SharePeople, look: (() -> ListLook)? = null) {
    val store = remember(screens, listId) { ViewModelStore() }
    DisposableEffect(store) { onDispose { store.clear() } }
    val owner = remember(store) { object : ViewModelStoreOwner { override val viewModelStore = store } }
    val vm = viewModel(owner) { ShareLinkViewModel(screens, listId) }
    val state by vm.state.collectAsState()
    val model = (state as? ScreenState.Ready)?.model ?: return
    val listLayout by vm.listLayout.collectAsState()
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val c = LocalColors.current

    var creating by rememberSaveable { mutableStateOf(false) }
    var days by rememberSaveable { mutableStateOf<Int?>(30) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf(false) }
    var copyNew by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    val change by vm.change.collectAsState()
    val busy = change.busy

    fun copy(url: String) {
        scope.launch {
            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(context.getString(R.string.sharelink_field), url)))
            copied = true
        }
    }
    LaunchedEffect(model) {
        if (model.on) creating = false
        // Copied right away: what Create link is for.
        if (copyNew && model.url != null) {
            copyNew = false
            copy(model.url)
        }
    }
    LaunchedEffect(change) {
        if (change.failed) copyNew = false
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2000)
            copied = false
        }
    }
    Column(Modifier.fillMaxWidth().testTag("share-link"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(36.dp).background(if (model.on) c.selection else c.fillQuiet, CircleShape), contentAlignment = Alignment.Center) {
                Ico(LucidePaths.Link2, if (model.on) c.foreground else c.mutedForeground, 16.dp)
            }
            Column(Modifier.weight(1f)) {
                Txt(stringResource(R.string.sharelink_anyone), Type.body, c.foreground, maxLines = atLarge())
                Txt(stateWords(model), Type.xs, c.mutedForeground, Modifier.testTag("share-link-state"), maxLines = 3)
            }
            if (model.owner && !model.on && !creating) {
                OutlinedButton(
                    onClick = {
                        creating = true
                        vm.readLayout(look ?: { PrefsListStore(context.applicationContext).look(listId) })
                    },
                    enabled = !busy,
                    modifier = Modifier.testTag("share-link-start"),
                ) { Text(stringResource(R.string.sharelink_create)) }
            }
        }

        if (model.owner && creating && !model.on) {
            val layout = picked ?: listLayout
            Column(Modifier.fillMaxWidth().testTag("share-link-options"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Setting(stringResource(R.string.sharelink_access)) {
                    Ico(LucidePaths.Eye, c.mutedForeground, 16.dp)
                    Spacer(Modifier.width(6.dp))
                    Txt(stringResource(R.string.sharelink_view_only), Type.body, c.foreground)
                }
                Setting(stringResource(R.string.sharelink_expires)) {
                    Pick("share-link-expiry", stringResource(R.string.sharelink_expires), EXPIRIES, days, words = { expiryWords(it) }, enabled = !busy) { days = it }
                }
                Setting(stringResource(R.string.sharelink_shows_as)) {
                    Pick("share-link-layout", stringResource(R.string.sharelink_shows_as), LAYOUTS, layout, words = { layoutWords(it) }, enabled = !busy) { picked = it }
                }
                Button(
                    onClick = {
                        copyNew = true
                        vm.create(days, layout)
                    },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("share-link-create"),
                ) { Text(stringResource(R.string.sharelink_create)) }
                Txt(stringResource(R.string.sharelink_needs_connection), Type.xs, c.mutedForeground, maxLines = 3)
            }
        }

        if (model.on && model.owner && model.url != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Txt(
                    model.url,
                    Type.xs,
                    c.mutedForeground,
                    Modifier
                        .weight(1f)
                        .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .testTag("share-link-url"),
                )
                Button(onClick = { copy(model.url) }, modifier = Modifier.testTag("share-link-copy")) {
                    Ico(if (copied) LucidePaths.Check else LucidePaths.Copy, c.onPrimary, 16.dp)
                    Spacer(Modifier.width(6.dp))
                    Text(stringResource(if (copied) R.string.sharelink_copied else R.string.sharelink_copy))
                }
            }
            Setting(stringResource(R.string.sharelink_shows_as)) {
                Pick("share-link-layout", stringResource(R.string.sharelink_shows_as), LAYOUTS, model.layout ?: listLayout, words = { layoutWords(it) }, enabled = !busy) {
                    if (it != model.layout) vm.setLayout(it)
                }
            }
            Txt(opensWords(model), Type.xs, c.mutedForeground, Modifier.testTag("share-link-opens"), maxLines = 3)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                var menu by remember { mutableStateOf(false) }
                Box {
                    val label = stringResource(R.string.sharelink_change_label)
                    TextButton(onClick = { menu = true }, enabled = !busy, modifier = Modifier.semantics { contentDescription = label }.testTag("share-link-change")) {
                        Text(stringResource(R.string.sharelink_change), color = c.mutedForeground)
                    }
                    Menu(menu, { menu = false }, "share-link-change", EXPIRIES, { expiryWords(it) }, null) { vm.setExpiry(it) }
                }
                TextButton(onClick = { asking = true }, enabled = !busy, modifier = Modifier.testTag("share-link-off")) {
                    Text(stringResource(R.string.sharelink_turn_off), color = c.destructive)
                }
            }
        } else if (model.on && !model.owner) {
            Txt(stringResource(R.string.sharelink_owner_only), Type.xs, c.mutedForeground, maxLines = 3)
        }
        if (change.failed || (model.offline && model.owner)) {
            Txt(stringResource(R.string.settings_offline), Type.body, c.destructive, Modifier.announced().testTag("share-link-error"), maxLines = 3)
        }
    }

    if (asking) {
        val others = people.people.filter { !it.me && !it.invited }.map { it.name.ifEmpty { stringResource(R.string.untitled) } }
        var rekey = stringResource(R.string.sharelink_off_rekey, name.ifEmpty { stringResource(R.string.untitled) })
        if (others.isNotEmpty()) rekey += " " + stringResource(R.string.sharelink_off_members, others.joinToString(", "))
        AlertDialog(
            onDismissRequest = { asking = false },
            // A window of its own: the root's testTagsAsResourceId doesn't reach it.
            modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("share-link-off-dialog"),
            title = { Text(stringResource(R.string.sharelink_off_title)) },
            text = { Text(stringResource(R.string.sharelink_off_desc) + "\n\n" + rekey) },
            dismissButton = {
                TextButton(onClick = { asking = false }, modifier = Modifier.testTag("share-link-off-cancel")) {
                    Text(stringResource(R.string.action_cancel), color = c.foreground)
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        asking = false
                        vm.turnOff()
                    },
                    modifier = Modifier.testTag("share-link-off-confirm"),
                ) { Text(stringResource(R.string.sharelink_off_confirm), color = c.destructive) }
            },
        )
    }
}

/** One line of the link's settings: [label] on the left, [value] on the right. */
@Composable
private fun Setting(label: String, value: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Txt(label, Type.body, LocalColors.current.mutedForeground, Modifier.weight(1f), maxLines = atLarge())
        value()
    }
}

/** A choice as the people rows' role: its words with a chevron, opening a menu. */
@Composable
private fun <T> Pick(tag: String, label: String, options: List<T>, current: T, words: @Composable (T) -> String, enabled: Boolean, onPick: (T) -> Unit) {
    val c = LocalColors.current
    var menu by remember { mutableStateOf(false) }
    // (The label beside it is a stop of its own.)
    val said = stringResource(R.string.share_role_label, label, words(current))
    Box {
        TextButton(onClick = { menu = true }, enabled = enabled, contentPadding = PaddingValues(horizontal = 8.dp), modifier = Modifier.semantics { contentDescription = said }.testTag(tag)) {
            Text(words(current), color = c.foreground)
            Spacer(Modifier.width(2.dp))
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
        }
        Menu(menu, { menu = false }, tag, options, words, { it == current }, onPick)
    }
}

@Composable
private fun <T> Menu(shown: Boolean, onDismiss: () -> Unit, tag: String, options: List<T>, words: @Composable (T) -> String, picked: ((T) -> Boolean)?, onPick: (T) -> Unit) {
    DropdownMenu(expanded = shown, onDismissRequest = onDismiss, shape = RoundedCornerShape(Radii.radiusXl), modifier = Modifier.semantics { testTagsAsResourceId = true }) {
        options.forEach { option ->
            DropdownMenuItem(
                text = { Text(words(option)) },
                onClick = {
                    onDismiss()
                    onPick(option)
                },
                colors = menuItemColors(),
                modifier = Modifier.testTag("$tag-$option").semantics { picked?.let { selected = it(option) } },
            )
        }
    }
}

@Composable
private fun expiryWords(days: Int?) = stringResource(
    when (days) {
        1 -> R.string.sharelink_expires_1
        7 -> R.string.sharelink_expires_7
        30 -> R.string.sharelink_expires_30
        else -> R.string.sharelink_expires_never
    },
)

@Composable
private fun layoutWords(layout: String) = stringResource(if (layout == "board") R.string.layout_board else R.string.layout_list)

/** "View only · expires 14 Dec" once it's on, else that it's off. */
@Composable
private fun stateWords(m: ShareLinkModel): String = when {
    !m.on -> stringResource(R.string.sharelink_off)
    m.expiresAt != null -> stringResource(R.string.sharelink_on_until, shortDate(moment(m.expiresAt)))
    // Only the server's answer says it never ends: the last sync only knows there is one.
    m.answered -> stringResource(R.string.sharelink_on_never)
    else -> stringResource(R.string.sharelink_view_only)
}

/** "Opened 4 times, last today at 14:02", or "Not opened yet"; nothing until the server said. */
@Composable
private fun opensWords(m: ShareLinkModel): String {
    val opens = m.opens ?: return ""
    if (opens == 0 || m.lastOpenedAt == null) return stringResource(R.string.sharelink_not_opened)
    val at = moment(m.lastOpenedAt)
    val today = LocalDate.now()
    val day = when (at.toLocalDate()) {
        today -> stringResource(R.string.sharelink_today)
        today.minusDays(1) -> stringResource(R.string.sharelink_yesterday)
        else -> shortDate(at)
    }
    val time = currentRowWords().time("%d:%d".format(Locale.ROOT, at.hour, at.minute))
    return pluralStringResource(R.plurals.sharelink_opened, opens, opens, stringResource(R.string.sharelink_at, day, time))
}

private fun moment(iso: String): ZonedDateTime = Instant.parse(iso).atZone(ZoneId.systemDefault())

/** "14 Dec", with the year when it isn't this one. */
@Composable
private fun shortDate(at: ZonedDateTime): String {
    val locale = LocalConfiguration.current.locales[0]
    val skeleton = if (at.year == LocalDate.now().year) "dMMM" else "dMMMy"
    return DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(at)
}
