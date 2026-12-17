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
import android.net.Uri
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
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.core.Upload
import kotlinx.coroutines.flow.SharedFlow
import com.ensydo.nativeapp.ui.lucide.File
import com.ensydo.nativeapp.ui.lucide.Image
import com.ensydo.nativeapp.ui.lucide.Paperclip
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
        attachments.forEach { a -> AttachmentRow(a, onOpen, onRemove) }
        uploads.forEach { u -> UploadRow(u) }
        errors.forEach { e -> Txt(e, Type.body, c.destructive, Modifier.padding(start = 4.dp).testTag("attach-error"), maxLines = 3) }
    }
}

@Composable
private fun AttachmentRow(a: CardAttachment, onOpen: ((CardAttachment) -> Unit)?, onRemove: ((CardAttachment) -> Unit)?) {
    val c = LocalColors.current
    val open = stringResource(R.string.attachment_open, a.name)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 2.dp).testTag("attachment"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Badge(a)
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

// @feature:attachments.upload-progress
@Composable
private fun UploadRow(u: Upload) {
    val c = LocalColors.current
    val fraction = if (u.total > 0) (u.sent.toFloat() / u.total).coerceIn(0f, 1f) else 0f
    // In the rows' columns: the spinner where a badge is, the words where a name is, how far where a size is.
    Column(Modifier.fillMaxWidth().padding(vertical = 2.dp).testTag("attachment-uploading"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
                // Animations off: no endless spin, a still ring at how far it is.
                if (LocalMotion.current.reduced) {
                    CircularProgressIndicator({ fraction }, Modifier.size(18.dp), color = c.primary, trackColor = c.border, strokeWidth = 2.dp)
                } else {
                    CircularProgressIndicator(Modifier.size(18.dp), color = c.primary, trackColor = c.border, strokeWidth = 2.dp)
                }
            }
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
 * The card band's attach button (the web's TaskDetailFooter `attach` quick menu, phone): its menu
 * picks photos or videos with the system's Photo Picker, or any files with the Storage Access
 * Framework; what's picked goes to [onPicked], in the order picked.
 */
// @feature:attachments.add
@Composable
fun CardAttachButton(onPicked: (List<Uri>) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    var open by remember { mutableStateOf(false) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { onPicked(it) }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { onPicked(it) }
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
            DropdownMenuItem(
                text = { Text(stringResource(R.string.attach_photos), maxLines = 1) },
                leadingIcon = { Ico(LucidePaths.Image, c.mutedForeground, 18.dp) },
                onClick = {
                    open = false
                    photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                },
                modifier = Modifier.testTag("attach-photos"),
            )
            DropdownMenuItem(
                text = { Text(stringResource(R.string.attach_files), maxLines = 1) },
                leadingIcon = { Ico(LucidePaths.File, c.mutedForeground, 18.dp) },
                onClick = {
                    open = false
                    files.launch(arrayOf("*/*"))
                },
                modifier = Modifier.testTag("attach-files"),
            )
        }
    }
}

/**
 * Why [item]'s files didn't attach since the card opened, as said (the web's `fileErrorMessage`
 * for the core's failure codes); a cancelled one says nothing.
 */
@Composable
fun rememberAttachErrors(ended: SharedFlow<FilesNote.Done>, item: String): List<String> {
    val ctx = LocalContext.current
    var errors by remember(item) { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(item) {
        ended.collect { e ->
            if (e.call != "attach" || e.item != item || e.outcome != "failed") return@collect
            val word = when (e.code) {
                "cancelled" -> return@collect
                "quota", "too_large", "too_many_files" -> R.string.attachment_too_big
                "no_access" -> R.string.attachment_no_access
                "unreachable" -> R.string.attachment_offline
                else -> R.string.attachment_failed
            }
            errors = errors + ctx.getString(word)
        }
    }
    return errors
}
