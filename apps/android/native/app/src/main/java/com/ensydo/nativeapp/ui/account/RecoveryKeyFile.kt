package com.ensydo.nativeapp.ui.account

import android.content.ClipData
import android.content.ClipDescription
import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.RecoveryKey
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.largestLetters
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * What the recovery key's file says, line by line: the same in the text file and the PDF
 * (RecoveryKeyForm.svelte's `fileText`). Never logged: its `toString` leaves the key out.
 */
@Immutable
class RecoveryKeyText(val title: String, val key: String, val details: List<String>, val intro: String, val keep: String) {
    /** The text file (the web's `download`). */
    fun plain(): String = (listOf(title, "", key, "") + details + listOf("", intro, keep, "")).joinToString("\n")

    override fun toString() = "RecoveryKeyText"
}

/** The file's words in the app's language, for [account]'s [key], made today (UTC, as the web's `toISOString`). */
@Composable
fun recoveryKeyText(key: RecoveryKey, account: String): RecoveryKeyText = RecoveryKeyText(
    title = stringResource(R.string.rk_file_title),
    key = key.value,
    details = listOf(
        stringResource(R.string.rk_file_account, account),
        stringResource(R.string.rk_file_created, LocalDate.now(ZoneOffset.UTC).toString()),
    ),
    intro = stringResource(R.string.rk_file_only_way_password),
    keep = stringResource(R.string.rk_file_keep),
)

/**
 * The recovery key as a one-page A4 PDF to print (the web's recovery-pdf.ts), drawn on this
 * device with Android's [PdfDocument]: the key never leaves it. Runs off the main thread.
 */
fun writeRecoveryPdf(text: RecoveryKeyText, out: java.io.OutputStream) {
    val doc = PdfDocument()
    try {
        // A4 in points.
        val page = doc.startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
        val canvas = page.canvas
        val margin = 64f
        val width = (595 - 2 * margin).toInt()
        var y = margin
        fun block(s: String, size: Float, face: Typeface, gap: Float) {
            val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = size
                typeface = face
            }
            val layout = StaticLayout.Builder.obtain(s, 0, s.length, paint, width).setAlignment(Layout.Alignment.ALIGN_NORMAL).build()
            canvas.save()
            canvas.translate(margin, y)
            layout.draw(canvas)
            canvas.restore()
            y += layout.height + gap
        }
        block(text.title, 22f, Typeface.DEFAULT_BOLD, 28f)
        // The key in two lines of four groups, never broken inside a group.
        val groups = text.key.split('-')
        val lines = groups.chunked(4).joinToString("\n") { it.joinToString("-") }
        block(lines, 20f, Typeface.MONOSPACE, 28f)
        text.details.forEach { block(it, 11f, Typeface.DEFAULT, 4f) }
        y += 20f
        block(text.intro, 11f, Typeface.DEFAULT, 6f)
        block(text.keep, 11f, Typeface.DEFAULT, 6f)
        doc.finishPage(page)
        doc.writeTo(out)
    } finally {
        doc.close()
    }
}

/** Writes [bytes] to the document the system's file picker made, off the main thread; whether it worked. */
private suspend fun writeTo(context: Context, uri: Uri, write: (java.io.OutputStream) -> Unit): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        context.contentResolver.openOutputStream(uri, "wt")?.use(write) ?: error("no stream")
    }.onFailure { Log.w("RecoveryKey", "saving the recovery key failed: ${it.javaClass.simpleName}") }.isSuccess
}

/**
 * Ways to keep a new recovery key (RecoveryKeyForm.svelte's buttons): copy it (marked sensitive,
 * so the keyboard's clipboard hides it), save it as a text file or as a PDF to print, each where
 * the user picks in the system's file picker. [onError] gets the failure's words.
 */
// @feature:backup.recovery-key
@Composable
fun RecoveryKeyActions(key: RecoveryKey, account: String, onError: (String?) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    val text = recoveryKeyText(key, account)
    val pdfFailed = stringResource(R.string.rk_pdf_failed)
    val textFailed = stringResource(R.string.rk_text_failed)
    val copyFailed = stringResource(R.string.rk_copy_failed)
    val saveText = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch { onError(if (writeTo(context, uri) { it.write(text.plain().toByteArray()) }) null else textFailed) }
    }
    val savePdf = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch { onError(if (writeTo(context, uri) { writeRecoveryPdf(text, it) }) null else pdfFailed) }
    }
    // Side by side; one under another with the largest letters, where a third of the width breaks "Download".
    FlowRow(
        modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        maxItemsInEachRow = if (largestLetters()) 1 else 3,
    ) {
        KeyAction(stringResource(if (copied) R.string.action_copied else R.string.action_copy), "rk-copy", Modifier.weight(1f)) {
            val clip = ClipData.newPlainText("", key.value).apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                }
            }
            scope.launch {
                runCatching { clipboard.setClipEntry(ClipEntry(clip)) }
                    .onSuccess { copied = true }
                    .onFailure { onError(copyFailed) }
            }
        }
        KeyAction(stringResource(R.string.action_download), "rk-download", Modifier.weight(1f)) { saveText.launch("ensydo-recovery-key.txt") }
        KeyAction(stringResource(R.string.rk_save_pdf), "rk-pdf", Modifier.weight(1f)) { savePdf.launch("ensydo-recovery-key.pdf") }
    }
}

/** One of [RecoveryKeyActions]' buttons: grey ([OutlinedButton]'s fill), its label in up to two lines. */
@Composable
private fun KeyAction(label: String, tag: String, modifier: Modifier, onClick: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusControl)
    PressBox(
        onClick = onClick,
        modifier = modifier.heightIn(min = ControlsTouch.control).testTag(tag),
        shape = shape,
        fill = c.fillQuiet,
    ) {
        Column(Modifier.padding(horizontal = 6.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Txt(label, Type.rowMedium, c.foreground, maxLines = 2)
        }
    }
}
