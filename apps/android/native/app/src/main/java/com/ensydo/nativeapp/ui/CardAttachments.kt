package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import androidx.activity.result.IntentSenderRequest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.Upload
import kotlinx.coroutines.flow.SharedFlow
import com.ensydo.nativeapp.AttachSources
import com.ensydo.nativeapp.Scanner
import com.ensydo.nativeapp.ui.lucide.Camera
import com.ensydo.nativeapp.ui.lucide.FolderOpen
import com.ensydo.nativeapp.ui.lucide.Images
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.lucide.ScanText
import kotlinx.coroutines.launch
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import java.text.NumberFormat

/**
 * A task's files on its card (the web's TaskAttachments.svelte and AttachmentList.svelte): a
 * heading, the core's attachments as rows with their type badge, name and size, and the files on
 * their way ([uploads]: a spinner, how far, a bar). A row's name opens it ([onOpen]); its ✕
 * removes it ([onRemove]). Nothing shows when there's neither.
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
) {
    if (attachments.isEmpty() && uploads.isEmpty() && errors.isEmpty()) return
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().testTag("attachments"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Txt(
            stringResource(R.string.attachments),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.mutedForeground,
            Modifier.padding(start = 4.dp, bottom = 2.dp),
        )
        attachments.forEach { a -> AttachmentRow(a, a.id in opening, onOpen, onRemove) }
        uploads.forEach { u -> UploadRow(u) }
        errors.forEach { e -> Txt(e, Type.body, c.destructive, Modifier.padding(start = 4.dp).testTag("attach-error"), maxLines = 3) }
    }
}

@Composable
private fun AttachmentRow(a: CardAttachment, opening: Boolean, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?) {
    val c = LocalColors.current
    val open = stringResource(if (opening) R.string.attachment_opening else R.string.attachment_open, a.name)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 2.dp).testTag("attachment"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // @feature:attachments.viewer
        if (opening) Spinner(Modifier.testTag("attachment-opening")) else Badge(a)
        Txt(
            a.name,
            Type.body,
            c.foreground,
            if (onOpen != null) Modifier.weight(1f).semantics { contentDescription = open }.tap { onOpen(a) }.testTag("attachment-open") else Modifier.weight(1f),
        )
        sizeText(a)?.let { Txt(it, Type.xs, c.mutedForeground) }
        if (onRemove != null) {
            val remove = stringResource(R.string.attachment_remove)
            Box(
                Modifier.size(32.dp).semantics { contentDescription = remove }.tap { onRemove(a) }.testTag("attachment-remove"),
                contentAlignment = Alignment.Center,
            ) { Ico(LucidePaths.X, c.mutedForeground, size = 16.dp) }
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
private fun sizeText(a: CardAttachment): String? {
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
    Column(Modifier.fillMaxWidth().padding(vertical = 2.dp).testTag("attachment-uploading"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Spinner(fraction = { fraction })
            Txt(stringResource(R.string.attachment_uploading, u.name), Type.body, c.mutedForeground, Modifier.weight(1f))
            // As the language writes a share ("42%", "42 %"): the web's formatProgress.
            Txt(NumberFormat.getPercentInstance().format(fraction.toDouble()), Type.xs, c.mutedForeground)
            Spacer(Modifier.width(32.dp))
        }
        Box(Modifier.padding(start = 48.dp, end = 44.dp).fillMaxWidth().height(4.dp).background(c.border, RoundedCornerShape(Radii.radiusSm))) {
            Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(c.primary, RoundedCornerShape(Radii.radiusSm)))
        }
    }
}


/**
 * What the attach button does with the camera app and the scanner (attachments.camera-scan), the
 * app's [com.ensydo.nativeapp.AttachActions] for the card's task: [newPhoto] makes the file the
 * camera writes (its path and URI), [photoTaken] attaches it or drops it, [cameraFailed] says the
 * camera gave no photo (dropping [newPhoto]'s file, if any), [scanned] attaches the scanner's PDF,
 * [scanFailed] says the scanner didn't start or failed.
 */
class AttachTaking(
    val newPhoto: suspend () -> Pair<String, Uri>?,
    val photoTaken: (path: String, ok: Boolean) -> Unit,
    val cameraFailed: (path: String?) -> Unit,
    val scanned: (Uri) -> Unit,
    val scanFailed: () -> Unit,
)

/**
 * The card band's attach button (the web's AttachSourceSheet, its entries in its order): Take a
 * photo with the camera app, choose photos or videos with the system's Photo Picker, any files
 * with the Storage Access Framework, and Scan a document with Google's scanner. The camera and the
 * scanner show only where this phone has them ([sources], the app's, worked out once at its
 * start) and something takes what they make ([taking]); what's picked goes to [onPicked], in the
 * order picked.
 */
// @feature:attachments.add
@Composable
fun CardAttachButton(
    onPicked: (List<Uri>) -> Unit,
    modifier: Modifier = Modifier,
    taking: AttachTaking? = null,
    sources: AttachSources = AttachSources(),
) {
    val c = LocalColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf(false) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { onPicked(it) }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { onPicked(it) }
    // The photo's file, kept over the process's end while the camera app is in front.
    var photoAt by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        photoAt?.let { taking?.photoTaken(it, ok) }
        photoAt = null
    }
    val scanner = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        when (r.resultCode) {
            // Left without a scan: nothing to say.
            Activity.RESULT_CANCELED -> Unit
            Activity.RESULT_OK -> Scanner.pdf(r.data)?.let { taking?.scanned(it) } ?: taking?.scanFailed()
            // The scanner's own error (a model it couldn't load, …).
            else -> taking?.scanFailed()
        }
    }
    val label = stringResource(R.string.attach_file)
    Box(modifier) {
        Box(
            Modifier
                .size(width = 40.dp, height = 44.dp)
                .tap { open = true }
                .testTag("detail-attach")
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) { Ico(LucidePaths.Paperclip, c.mutedForeground, 22.dp) }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = RoundedCornerShape(Radii.radiusXl),
            modifier = Modifier.testTag("attach-menu"),
        ) {
            // @feature:attachments.camera-scan
            if (taking != null && sources.camera) {
                AttachEntry(R.string.attach_camera, LucidePaths.Camera, "attach-camera") {
                    open = false
                    scope.launch {
                        // No file for it (a full disk): the camera doesn't start.
                        val (path, uri) = taking.newPhoto() ?: return@launch taking.cameraFailed(null)
                        photoAt = path
                        runCatching { camera.launch(uri) }.onFailure {
                            photoAt = null
                            taking.cameraFailed(path)
                        }
                    }
                }
            }
            AttachEntry(R.string.attach_photos, LucidePaths.Images, "attach-photos") {
                open = false
                photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
            }
            AttachEntry(R.string.attach_files, LucidePaths.FolderOpen, "attach-files") {
                open = false
                files.launch(arrayOf("*/*"))
            }
            // @feature:attachments.camera-scan
            if (taking != null && sources.scan) {
                AttachEntry(R.string.attach_scan, LucidePaths.ScanText, "attach-scan") {
                    open = false
                    val activity = context.activity() ?: return@AttachEntry taking.scanFailed()
                    Scanner.start(activity, { sender ->
                        runCatching { scanner.launch(IntentSenderRequest.Builder(sender).build()) }.onFailure { taking.scanFailed() }
                    }, taking.scanFailed)
                }
            }
        }
    }
}

@Composable
private fun AttachEntry(text: Int, icon: List<String>, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(stringResource(text), maxLines = 1) },
        leadingIcon = { Ico(icon, LocalColors.current.mutedForeground, 18.dp) },
        onClick = onClick,
        modifier = Modifier.testTag(tag),
    )
}

/** The activity this context is in (the scanner starts from one); null outside one. */
private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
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

/** What a failed attach or open says (a string resource); null for what says nothing. */
internal fun attachErrorWord(e: FilesNote.Done): Int? {
    if (e.outcome != "failed") return null
    return when (e.call) {
        "attach" -> when (e.code) {
            "cancelled" -> null
            "quota", "too_large", "too_many_files" -> R.string.attachment_too_big
            "no_access" -> R.string.attachment_no_access
            "unreachable" -> R.string.attachment_offline
            // @feature:attachments.camera-scan
            FilesHub.SCAN_FAILED -> R.string.attach_scan_failed
            FilesHub.CAMERA_FAILED -> R.string.attach_camera_failed
            else -> R.string.attachment_failed
        }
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
