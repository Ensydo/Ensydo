package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.PreviewSource
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.DraftFiles
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.Upload
import kotlinx.coroutines.flow.SharedFlow
import com.ensydo.nativeapp.AttachSources
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.Camera
import com.ensydo.nativeapp.ui.lucide.FolderOpen
import com.ensydo.nativeapp.ui.lucide.Images
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.ScanText
import com.ensydo.nativeapp.ui.lucide.Signature
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import java.text.NumberFormat

/**
 * A task's files on its card, and a new task's before it's added (the web's TaskAttachments.svelte and AttachmentList.svelte): a
 * heading, the core's attachments (pictures and videos as tiles with their previews, documents as
 * pages, the others as rows with their type badge, name and size: CardTiles.kt), and the files on
 * their way ([uploads]: a picture as its tile from its own bytes, the others a spinner, how far,
 * a bar). A tile or a row's name opens it ([onOpen]); its ✕ removes it ([onRemove]). The photos and scans whose upload didn't succeed ([kept]) stay on this
 * device, with Try again ([onRetry]) and Save ([onSave], a copy in Downloads). Nothing shows when
 * there's none of these.
 */
// @feature:attachments.add
@Composable
fun CardAttachments(
    attachments: List<CardAttachment>,
    uploads: List<Upload>,
    onOpen: ((CardAttachment) -> Unit)?,
    onRemove: ((CardAttachment) -> Unit)?,
    modifier: Modifier = Modifier,
    /** Why files didn't attach, as said (the web's `attach-error` lines). */
    errors: List<String> = emptyList(),
    /** The attachments being opened (their ids): a spinner where their badge is. */
    opening: Set<String> = emptySet(),
    /** The photos and scans kept on this device because their upload didn't succeed. */
    kept: List<KeptFile> = emptyList(),
    onRetry: (KeptFile) -> Unit = {},
    onSave: ((KeptFile) -> Unit)? = null,
    /** Deletes a kept file without uploading it, once the user confirmed. */
    onDiscard: ((KeptFile) -> Unit)? = null,
    /** The task (or a new task's card) the files are on, for their previews. */
    item: String = "",
    /** Where the tiles' previews come from; none: their placeholders only. */
    previews: PreviewSource? = null,
) {
    if (attachments.isEmpty() && uploads.isEmpty() && errors.isEmpty() && kept.isEmpty()) return
    val c = LocalColors.current
    // Each kind shown the way it's used (AttachmentList.svelte): pictures and videos as tiles,
    // documents as pages, the others as rows; pictures on their way as tiles from their own bytes.
    // No previews: every file keeps its row, with its name and size. A new task's card has its
    // files' own (AttachPreviews.staged), from their bytes on this device.
    val source = previews ?: LocalPreviews.current
    val tiles = if (source == null) emptyList() else attachments.filter(::isTile)
    val pages = if (source == null) emptyList() else attachments.filter(::isPage)
    // Recordings play in place (CardAudio.kt); a new task's keep their row: the player plays what the core opens, and they aren't attached yet.
    val sounds = if (source == null || LocalAudio.current == null || DraftFiles.isKey(item)) emptyList() else attachments.filter(::isAudio)
    val rows = if (source == null) attachments else attachments.filter { !isTile(it) && !isPage(it) && it !in sounds }
    val comingPictures = if (source == null) emptyList() else uploads.filter { it.source != null }
    val comingFiles = if (source == null) uploads else uploads.filter { it.source == null }
    Column(modifier.fillMaxWidth().testTag("attachments"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(
            stringResource(R.string.attachments),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.mutedForeground,
            Modifier.padding(start = 4.dp, bottom = 2.dp),
        )
        CompositionLocalProvider(LocalPreviews provides source) {
            if (tiles.isNotEmpty() || comingPictures.isNotEmpty()) {
                Box(Modifier.padding(bottom = 4.dp)) { MediaGrid(item, tiles, comingPictures, opening, onOpen, onRemove) }
            }
            if (pages.isNotEmpty()) Box(Modifier.padding(bottom = 4.dp)) { PageStrip(item, pages, opening, onOpen, onRemove) }
            sounds.forEach { a -> key(a.id) { AudioRow(item, a, onRemove = onRemove) } }
        }
        if (rows.isNotEmpty()) Column { rows.forEach { a -> AttachmentRow(a, a.id in opening, onOpen, onRemove) } }
        comingFiles.forEach { u -> UploadRow(u) }
        kept.forEach { k -> KeptRow(k, onRetry, onSave, onDiscard) }
        errors.forEach { e -> Txt(e, Type.body, c.destructive, Modifier.padding(start = 4.dp).announced().testTag("attach-error"), maxLines = 3) }
    }
}

/**
 * A file's row: its badge (a spinner while it [opening]), its name ([onOpen]), its size, its ✕
 * ([onRemove]). A comment's files too. 48 tall, one right under the other: each ✕ has a finger's room (NpTdkIHp).
 */
@Composable
internal fun AttachmentRow(a: CardAttachment, opening: Boolean, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?) {
    val c = LocalColors.current
    val open = stringResource(if (opening) R.string.attachment_opening else R.string.attachment_open, a.name)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 4.dp).testTag("attachment"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // @feature:attachments.viewer
        if (opening) Spinner(Modifier.testTag("attachment-opening")) else Badge(a)
        Spacer(Modifier.width(12.dp))
        Txt(
            a.name,
            Type.body,
            c.foreground,
            if (onOpen != null) Modifier.weight(1f).semantics { contentDescription = open }.tap { onOpen(a) }.testTag("attachment-open") else Modifier.weight(1f),
        )
        sizeText(a)?.let { Txt(it, Type.xs, c.mutedForeground, Modifier.padding(start = 12.dp)) }
        if (onRemove != null) {
            val remove = stringResource(R.string.attachment_remove_named, a.name)
            SmallButton(remove, { onRemove(a) }, Modifier.testTag("attachment-remove"), end = 0.dp) { Ico(LucidePaths.X, c.mutedForeground, size = 16.dp) }
        }
    }
}

/** The type badge: the core's label on its kind's tint (`attachment-kind.ts` `TINT`). */
@Composable
private fun Badge(a: CardAttachment) {
    Box(
        Modifier.size(36.dp).background(LocalColors.current.attachmentTint(a.kind), RoundedCornerShape(Radii.radiusMd)),
        contentAlignment = Alignment.Center,
    ) {
        Txt(a.label, Type.microNumber, LocalColors.current.onAttachmentTint)
    }
}

@Composable
internal fun sizeText(a: CardAttachment): String? {
    val n = a.sizeN ?: return null
    return when (a.sizeUnit) {
        "bytes" -> stringResource(R.string.size_bytes, n)
        "kb" -> stringResource(R.string.size_kb, n)
        "mb" -> stringResource(R.string.size_mb, n)
        "gb" -> stringResource(R.string.size_gb, n)
        else -> null
    }
}

/** A transfer under way, where a badge is: it spins; with animations off, a still ring at [fraction] (an open's has none: a quarter). */
@Composable
private fun Spinner(modifier: Modifier = Modifier, fraction: (() -> Float)? = null) {
    val c = LocalColors.current
    Box(modifier.size(36.dp), contentAlignment = Alignment.Center) {
        // Animations off: no endless spin.
        if (LocalMotion.current.reduced) {
            CircularProgressIndicator(fraction ?: { 0.25f }, Modifier.size(18.dp), color = c.primary, trackColor = c.border, strokeWidth = 2.dp)
        } else {
            CircularProgressIndicator(Modifier.size(18.dp), color = c.primary, trackColor = c.border, strokeWidth = 2.dp)
        }
    }
}

// @feature:attachments.upload-progress
@Composable
private fun UploadRow(u: Upload) {
    val c = LocalColors.current
    val fraction = if (u.total > 0) (u.sent.toFloat() / u.total).coerceIn(0f, 1f) else 0f
    // In the rows' columns: the spinner where a badge is, the words where a name is, how far where a size is.
    Column(Modifier.fillMaxWidth().padding(start = 4.dp, top = 2.dp, bottom = 2.dp).testTag("attachment-uploading"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Spinner(fraction = { fraction })
            Txt(stringResource(R.string.attachment_uploading, u.name), Type.body, c.mutedForeground, Modifier.weight(1f))
            // As the language writes a share ("42%", "42 %"): the web's formatProgress.
            Txt(NumberFormat.getPercentInstance().format(fraction.toDouble()), Type.xs, c.mutedForeground)
            Spacer(Modifier.width(36.dp))
        }
        Box(Modifier.padding(start = 48.dp, end = 48.dp).fillMaxWidth().height(4.dp).background(c.border, RoundedCornerShape(Radii.radiusSm))) {
            Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(c.primary, RoundedCornerShape(Radii.radiusSm)))
        }
    }
}

/**
 * A photo or scan whose upload didn't succeed, kept on this device until it does: its badge and
 * name, what became of it, and Try again and Save (to Downloads, so it's safe elsewhere too).
 */
// @feature:attachments.camera-scan
@Composable
private fun KeptRow(k: KeptFile, onRetry: (KeptFile) -> Unit, onSave: ((KeptFile) -> Unit)?, onDiscard: ((KeptFile) -> Unit)?) {
    val c = LocalColors.current
    var asking by remember(k.path) { mutableStateOf(false) }
    val (kind, label) = when {
        k.name.endsWith(".pdf", ignoreCase = true) -> "pdf" to "PDF"
        k.name.endsWith(".png", ignoreCase = true) -> "image" to "PNG"
        // @feature:attachments.drawing
        k.name.endsWith(AttachActions.DRAWING_END) -> "drawing" to "FILE"
        else -> "image" to "JPG"
    }
    Column(Modifier.fillMaxWidth().padding(start = 4.dp, top = 2.dp, bottom = 2.dp).testTag("attachment-kept"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(36.dp).background(c.attachmentTint(kind), RoundedCornerShape(Radii.radiusMd)),
                contentAlignment = Alignment.Center,
            ) { Txt(label, Type.microNumber, c.onAttachmentTint) }
            Column(Modifier.weight(1f)) {
                Txt(k.name, Type.body, c.foreground, maxLines = atLarge())
                Txt(stringResource(R.string.attachment_kept), Type.xs, c.mutedForeground, maxLines = atLarge(5, usual = 2))
            }
        }
        FlowRow(Modifier.padding(start = 40.dp)) {
            TextButton({ onRetry(k) }, Modifier.testTag("attachment-retry")) { Text(stringResource(R.string.attachment_retry)) }
            if (onSave != null) TextButton({ onSave(k) }, Modifier.testTag("attachment-save")) { Text(stringResource(R.string.save)) }
            // A way out for an upload that keeps failing: the only copy goes, so it asks first.
            if (onDiscard != null) TextButton({ asking = true }, Modifier.testTag("attachment-discard")) { Text(stringResource(R.string.attachment_discard), color = c.destructive) }
        }
        if (asking && onDiscard != null) {
            DiscardKeptDialog(k.name, onDiscard = { asking = false; onDiscard(k) }, onCancel = { asking = false })
        }
        when (k.saved) {
            true -> Txt(stringResource(R.string.attachment_downloaded, k.name), Type.xs, c.mutedForeground, Modifier.padding(start = 48.dp).announced().testTag("attachment-kept-saved"), maxLines = atLarge())
            false -> Txt(stringResource(R.string.attachment_save_failed, k.name), Type.xs, c.destructive, Modifier.padding(start = 48.dp).announced().testTag("attachment-kept-saved"), maxLines = atLarge())
            null -> Unit
        }
    }
}

/** "Discard Photo….jpg?": the only copy of a file that wasn't uploaded goes (styled like the app's other questions). */
// @feature:attachments.camera-scan
@Composable
private fun DiscardKeptDialog(name: String, onDiscard: () -> Unit, onCancel: () -> Unit) {
    val c = LocalColors.current
    AlertDialog(
        onDismissRequest = onCancel,
        modifier = Modifier.testTag("attachment-discard-dialog"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(R.string.attachment_discard_title, name)) },
        text = { Text(stringResource(R.string.attachment_discard_text)) },
        dismissButton = {
            TextButton(onClick = onCancel, modifier = Modifier.testTag("attachment-discard-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.foreground)
            }
        },
        confirmButton = {
            TextButton(onClick = onDiscard, modifier = Modifier.testTag("attachment-discard-confirm")) {
                Text(stringResource(R.string.attachment_discard), color = c.destructive)
            }
        },
    )
}

/**
 * What the attach button starts for the card's task (attachments.add, attachments.camera-scan):
 * the camera app, the Photo Picker, Files and the document scanner. The activity's
 * [com.ensydo.nativeapp.AttachLaunchers] makes it: their results come back to the activity, not
 * the card, which may be gone by then (the activity made anew behind the other app).
 */
@Immutable
class AttachTaking(
    val takePhoto: () -> Unit,
    val choosePhotos: () -> Unit,
    val chooseFiles: () -> Unit,
    val scan: () -> Unit,
    /** Draws a new one in the app's editor; null: not offered. */
    val draw: (() -> Unit)? = null,
)

/**
 * The card band's attach button (the web's AttachSourceSheet, its entries in its order): Take a
 * photo with the camera app, choose photos or videos with the system's Photo Picker, any files
 * with the Storage Access Framework, Scan a document with Google's scanner and Drawing ([taking]). The
 * camera and the scanner show only where this phone has them ([sources], the app's, worked out
 * once at its start).
 */
// @feature:attachments.add
@Composable
fun CardAttachButton(
    taking: AttachTaking,
    modifier: Modifier = Modifier,
    sources: AttachSources = AttachSources(),
    /** The button's test tag (a comment's composer has its own). */
    tag: String = "detail-attach",
    /** Its tap's size and its icon's: the card band's; a comment's composer has its buttons' size. */
    size: DpSize = DpSize(40.dp, 44.dp),
    icon: Dp = 22.dp,
) {
    val c = LocalColors.current
    // @feature:tasks.detail-actions
    // Not chosen for the band (Settings › Appearance): no button, and ⋯ → Attach a file opens its menu.
    val shared = LocalCardAttach.current
    val own = remember { mutableStateOf(false) }
    var open by (shared?.open ?: own)
    val shown = shared?.shown ?: true
    val label = stringResource(R.string.attach_file)
    Box(modifier) {
        if (shown) {
            Box(
                Modifier
                    .size(size)
                    .tap { open = true }
                    .testTag(tag)
                    .semantics { contentDescription = label },
                contentAlignment = Alignment.Center,
            ) { Ico(LucidePaths.Paperclip, c.mutedForeground, icon) }
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("attach-menu"),
        ) {
            // @feature:attachments.camera-scan
            if (sources.camera) {
                AttachEntry(R.string.attach_camera, LucidePaths.Camera, "attach-camera") {
                    open = false
                    taking.takePhoto()
                }
            }
            AttachEntry(R.string.attach_photos, LucidePaths.Images, "attach-photos") {
                open = false
                taking.choosePhotos()
            }
            AttachEntry(R.string.attach_files, LucidePaths.FolderOpen, "attach-files") {
                open = false
                taking.chooseFiles()
            }
            // @feature:attachments.camera-scan
            if (sources.scan) {
                AttachEntry(R.string.attach_scan, LucidePaths.ScanText, "attach-scan") {
                    open = false
                    taking.scan()
                }
            }
            // @feature:attachments.drawing
            taking.draw?.let { draw ->
                AttachEntry(R.string.attach_drawing, LucidePaths.Signature, "attach-drawing") {
                    open = false
                    draw()
                }
            }
        }
    }
}

/** The attach menu's entries for ⋯ → Attach ([CardMenuAll]). */
@Composable
fun attachEntries(taking: AttachTaking, sources: AttachSources): List<CardMenuEntry> = buildList {
    // @feature:attachments.camera-scan
    if (sources.camera) add(CardMenuEntry("attach-camera", stringResource(R.string.attach_camera), LucidePaths.Camera) { taking.takePhoto() })
    add(CardMenuEntry("attach-photos", stringResource(R.string.attach_photos), LucidePaths.Images) { taking.choosePhotos() })
    add(CardMenuEntry("attach-files", stringResource(R.string.attach_files), LucidePaths.FolderOpen) { taking.chooseFiles() })
    if (sources.scan) add(CardMenuEntry("attach-scan", stringResource(R.string.attach_scan), LucidePaths.ScanText) { taking.scan() })
}

@Composable
private fun AttachEntry(text: Int, icon: List<String>, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(stringResource(text), maxLines = atLarge(2)) },
        leadingIcon = { Ico(icon, LocalColors.current.mutedForeground, 18.dp) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
    )
}

/**
 * Why [item]'s files didn't attach or open since the card opened, as said (the web's
 * `fileErrorMessage` for the core's failure codes); a cancelled one says nothing.
 */
@Composable
fun rememberAttachErrors(ended: SharedFlow<FilesNote.Done>, item: String): List<String> {
    val ctx = LocalContext.current
    var errors by remember(item) { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(item) {
        ended.collect { e ->
            if (e.item != item) return@collect
            val word = attachErrorWord(e) ?: return@collect
            errors = errors + ctx.getString(word)
        }
    }
    return errors
}

/** What a failed attach says for the core's code (a string resource; a comment's files' too); null for a cancel. */
internal fun attachFailedWord(code: String?): Int? = when (code) {
    "cancelled" -> null
    "quota", "too_large", "too_many_files" -> R.string.attachment_too_big
    "no_access" -> R.string.attachment_no_access
    "unreachable" -> R.string.attachment_offline
    // @feature:attachments.camera-scan
    FilesHub.SCAN_FAILED -> R.string.attach_scan_failed
    FilesHub.CAMERA_FAILED -> R.string.attach_camera_failed
    // @feature:attachments.edit-picture
    FilesHub.EDIT_FAILED -> R.string.picture_save_failed
    else -> R.string.attachment_failed
}

/** What a failed attach or open says (a string resource); null for what says nothing. */
internal fun attachErrorWord(e: FilesNote.Done): Int? {
    if (e.outcome != "failed") return null
    return when (e.call) {
        "attach", "replace" -> attachFailedWord(e.code)
        // @feature:attachments.viewer
        "open" -> when (e.code) {
            "cancelled" -> null
            "unreachable" -> R.string.attachment_offline
            FilesHub.NO_APP -> R.string.attachment_no_app
            else -> R.string.attachment_load_failed
        }
        else -> null
    }
}

/**
 * The band's attach button as the card has it (tasks.detail-actions): [shown] there (chosen in
 * Settings › Appearance), and [open], its menu, which ⋯ → Attach a file opens when it isn't.
 */
class CardAttachOpen {
    var shown by mutableStateOf(true)
    val open: MutableState<Boolean> = mutableStateOf(false)
}

/** The card's [CardAttachOpen], for its [CardAttachButton]; none: the button shows, its menu its own. */
val LocalCardAttach = staticCompositionLocalOf<CardAttachOpen?> { null }
