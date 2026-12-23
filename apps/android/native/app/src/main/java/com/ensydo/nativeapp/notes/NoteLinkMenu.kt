package com.ensydo.nativeapp.notes

import android.content.ClipData
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Button
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.ExternalLink
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Unlink
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A link tapped in a note, and where its menu hangs: the tap's x and the bottom of the link's line, in the field's pixels. */
internal data class LinkTap(val link: NoteLink, val text: String, val at: IntOffset)

/**
 * What a tap on a link in a note offers, just below the link (the web's `LinkMenu` on a touch screen,
 * 8soyYMrN): open it, copy its address, edit its text and address, or take the link away (the text stays).
 * A stock M3 [DropdownMenu] with Lucide icons (docs/components.md). Without [onSave] and [onRemove]
 * (text that is only shown) it offers to open and copy only.
 */
// @feature:tasks.task-links
@Composable
internal fun NoteLinkMenu(
    tap: LinkTap,
    onOpen: () -> Unit,
    onSave: ((text: String, href: String) -> Unit)?,
    onRemove: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    val c = LocalColors.current
    var editing by remember(tap) { mutableStateOf(false) }
    var copied by remember(tap) { mutableStateOf(false) }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(copied) {
        if (!copied) return@LaunchedEffect
        delay(COPIED_MS)
        copied = false
    }
    val href = tap.link.href
    Box(Modifier.offset { tap.at }.size(0.dp)) {
        DropdownMenu(
            expanded = true,
            onDismissRequest = onDismiss,
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("link-menu"),
        ) {
            if (editing && onSave != null) {
                EditForm(tap.text, href, onCancel = { editing = false }, onSave = { t, h -> onDismiss(); onSave(t, h) })
                return@DropdownMenu
            }
            DropdownMenuItem(
                text = {
                    Column {
                        Text(stringResource(R.string.link_open))
                        Text(href, style = Type.xs.copy(color = c.mutedForeground), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                },
                leadingIcon = { Icon(lucide(LucidePaths.ExternalLink), null) },
                onClick = { onDismiss(); onOpen() },
                modifier = Modifier.testTag("link-menu-open"),
            )
            DropdownMenuItem(
                text = { Text(stringResource(if (copied) R.string.link_copied else R.string.link_copy)) },
                leadingIcon = {
                    if (copied) Icon(lucide(LucidePaths.Check), null, tint = c.primaryText) else Icon(lucide(LucidePaths.Copy), null)
                },
                onClick = {
                    // The menu stays, saying so for a moment (the web's).
                    scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(href, href))) }
                    copied = true
                },
                modifier = Modifier.testTag("link-menu-copy"),
            )
            if (onSave != null) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.link_edit)) },
                    leadingIcon = { Icon(lucide(LucidePaths.Pencil), null) },
                    onClick = { editing = true },
                    modifier = Modifier.testTag("link-menu-edit"),
                )
            }
            if (onRemove != null) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.link_remove)) },
                    leadingIcon = { Icon(lucide(LucidePaths.Unlink), null) },
                    onClick = { onDismiss(); onRemove() },
                    modifier = Modifier.testTag("link-menu-remove"),
                )
            }
        }
    }
}

/** The link's text and address to change; the address has the focus and the keyboard. Whether an address is safe is the core's: one it refuses changes nothing. */
@Composable
private fun EditForm(text: String, href: String, onCancel: () -> Unit, onSave: (String, String) -> Unit) {
    var newText by remember { mutableStateOf(text) }
    var newHref by remember { mutableStateOf(href) }
    val address = remember { FocusRequester() }
    LaunchedEffect(Unit) { address.requestFocus() }
    Column(
        Modifier.width(FORM_WIDTH).padding(horizontal = Spacing.spacing * 3, vertical = Spacing.spacing),
        verticalArrangement = Arrangement.spacedBy(Spacing.spacing * 2),
    ) {
        OutlinedTextField(
            newText,
            { newText = it },
            Modifier.fillMaxWidth().testTag("link-menu-text"),
            placeholder = { Text(stringResource(R.string.link_text)) },
            label = { Text(stringResource(R.string.link_text)) },
            singleLine = true,
        )
        OutlinedTextField(
            newHref,
            { newHref = it },
            Modifier.fillMaxWidth().focusRequester(address).testTag("link-menu-url"),
            placeholder = { Text("https://") },
            label = { Text(stringResource(R.string.format_link_url)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.spacing, androidx.compose.ui.Alignment.End)) {
            TextButton(onCancel, Modifier.testTag("link-menu-cancel")) { Text(stringResource(R.string.action_cancel), color = LocalColors.current.foreground) }
            Button({ onSave(newText.trim(), newHref.trim()) }, Modifier.testTag("link-menu-save"), enabled = newHref.isNotBlank()) {
                Text(stringResource(R.string.action_save))
            }
        }
    }
}

private const val COPIED_MS = 1200L
/** The web's `w-80`. */
private val FORM_WIDTH = Spacing.spacing * 80
