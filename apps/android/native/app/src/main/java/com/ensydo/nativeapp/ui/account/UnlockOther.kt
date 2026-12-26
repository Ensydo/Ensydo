package com.ensydo.nativeapp.ui.account

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.account.QrPhoto
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetForm
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.TextAction
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.tokens.FontWeights
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What a scanned or pasted code was to this phone (the core's `scan_device_link`): asked about
 * ([com.ensydo.nativeapp.UiState.deviceLinkAsk], the dialog takes it from there), on another
 * server than this account's, or no device link.
 */
@Immutable
sealed interface LinkTake {
    data object Asked : LinkTake

    data object NotALink : LinkTake

    /** The link's server [host], and the one this phone is signed in to ([home]), without the scheme. */
    data class OtherServer(val host: String, val home: String) : LinkTake
}

/** Why the row or the paste sheet can't go on: said in plain words, under it. */
private sealed interface TakeNote {
    data class Took(val take: LinkTake) : TakeNote

    data object NoCode : TakeNote

    data object NoCamera : TakeNote
}

/**
 * Settings › Account's "Unlock another device": the code a new device of this account shows
 * (DeviceLinkBody there), scanned with the camera app ([QrPhoto]) or its link pasted, goes to
 * [take] (the core reads it, for this account's server only); a device link then asks in
 * [DeviceLinkAskDialog] before the master key goes. The web's devices open the code with their own
 * camera; an App Link reaches this app only for the default server, so this is how a self-hosted
 * server's code reaches it. [camera]: a camera app takes photos here (else only Paste link).
 */
// @feature:account.unlock-other-device
@Composable
internal fun UnlockOtherGroup(camera: Boolean, take: suspend (String) -> LinkTake, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var note by remember { mutableStateOf<TakeNote?>(null) }
    var pasting by rememberSaveable { mutableStateOf(false) }
    // A photo was taken here: the camera app may have kept its own copy, which says so.
    var photoTaken by remember { mutableStateOf(false) }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        scope.launch {
            // Read and deleted off the main thread, whether a photo came or not.
            val text = withContext(Dispatchers.IO) { QrPhoto.read(context) }
            photoTaken = photoTaken || ok
            note = when {
                !ok -> null
                text == null -> TakeNote.NoCode
                else -> takeSafely(take, text).takeIf { it != LinkTake.Asked }?.let(TakeNote::Took)
            }
        }
    }
    UnlockOtherRow(
        camera = camera,
        note = note,
        photoTaken = photoTaken,
        onScan = {
            note = null
            scope.launch {
                val uri = runCatching { withContext(Dispatchers.IO) { QrPhoto.target(context) } }.getOrNull()
                val started = uri != null && try {
                    photo.launch(uri)
                    true
                } catch (_: ActivityNotFoundException) {
                    false
                }
                if (!started) note = TakeNote.NoCamera
            }
        },
        onPaste = {
            note = null
            pasting = true
        },
        modifier = modifier,
    )
    EnsydoSheet(visible = pasting, onDismiss = { pasting = false }) {
        SheetForm {
            PasteLinkBody(take, onClose = { pasting = false })
        }
    }
}

/** The row itself: what it does, Scan (with a camera app), Paste link, and the last scan's note. */
// @feature:account.unlock-other-device
@Composable
private fun UnlockOtherRow(camera: Boolean, note: TakeNote?, photoTaken: Boolean, onScan: () -> Unit, onPaste: () -> Unit, modifier: Modifier) {
    val c = LocalColors.current
    Group(stringResource(R.string.link_other_group), modifier = modifier.testTag("unlock-other")) {
        SettingRow(
            stringResource(R.string.link_other_row),
            stringResource(R.string.link_other_desc),
            "unlock-other-row",
            action = if (camera) stringResource(R.string.link_scan) to onScan else null,
        ) {
            note?.let { Txt(noteText(it), Type.meta, c.foreground, Modifier.announced().testTag("unlock-other-note"), maxLines = 5) }
            if (photoTaken) {
                Txt(stringResource(R.string.link_photo_copy), Type.meta, c.mutedForeground, Modifier.testTag("unlock-other-photo-note"), maxLines = 4)
            }
            TextAction(
                stringResource(R.string.link_paste),
                "unlock-other-paste",
                style = Type.meta.copy(fontWeight = FontWeights.fontMedium),
                color = c.foreground,
                inset = 0.dp,
                onClick = onPaste,
            )
        }
    }
}

/** [take], with a failure it didn't expect read as "not a code" rather than a crash. */
private suspend fun takeSafely(take: suspend (String) -> LinkTake, text: String): LinkTake =
    try {
        take(text)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        LinkTake.NotALink
    }

/** Empties the clipboard if it still holds [text] (the link and its secret, taken now). */
private fun forgetClip(context: Context, text: String) {
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    runCatching {
        val held = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString() ?: return
        if (held.trim() != text.trim()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }
}

@Composable
private fun noteText(note: TakeNote): String = when (note) {
    TakeNote.NoCode -> stringResource(R.string.link_no_code)
    TakeNote.NoCamera -> stringResource(R.string.link_camera_failed)
    is TakeNote.Took -> takeText(note.take)
}

@Composable
private fun takeText(take: LinkTake): String = when (take) {
    is LinkTake.OtherServer -> stringResource(R.string.link_other_server, take.host, take.home)
    else -> stringResource(R.string.link_not_a_link)
}

/**
 * "Paste the link": the link the new device copied (it holds the secret: kept in memory only, out
 * of the saved state, no corrections or suggestions from the keyboard, and cleared once it's
 * taken, from the clipboard too if it's still there), read by the core as a scanned one.
 */
// @feature:account.unlock-other-device
@Composable
internal fun ColumnScope.PasteLinkBody(take: suspend (String) -> LinkTake, onClose: () -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf<LinkTake?>(null) }
    var busy by remember { mutableStateOf(false) }
    SheetTitle(stringResource(R.string.link_paste_title))
    Txt(stringResource(R.string.link_paste_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 4)
    val submit = submit@{
        if (busy || text.isBlank()) return@submit
        busy = true
        scope.launch {
            try {
                val got = takeSafely(take, text)
                if (got == LinkTake.Asked) {
                    forgetClip(context, text)
                    text = ""
                    onClose()
                } else {
                    refused = got
                }
            } finally {
                busy = false
            }
        }
        Unit
    }
    SheetField(
        stringResource(R.string.link_paste_label),
        text,
        {
            text = it
            refused = null
        },
        "unlock-other-link",
        keyboard = KeyboardType.Uri,
        ime = ImeAction.Done,
        onDone = submit,
        autoCorrect = false,
    )
    refused?.let { Txt(takeText(it), Type.xs, c.foreground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp).announced().testTag("unlock-other-refused"), maxLines = 5) }
    PrimaryButton(stringResource(R.string.link_paste_ok), "unlock-other-submit", enabled = !busy && text.isNotBlank(), onClick = submit)
    Cancel(busy, "unlock-other-cancel", onClose)
}
