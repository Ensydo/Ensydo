@file:OptIn(ExperimentalComposeUiApi::class, ExperimentalFoundationApi::class)

package com.ensydo.nativeapp.ui

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.core.view.inputmethod.EditorInfoCompat
import androidx.core.view.inputmethod.InputConnectionCompat
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.R

/**
 * Pasting and dropping files into an open card (the web's TaskDetail `onpastecapture` and
 * `ondrop`): a picture from the keyboard, a copied file, or one dragged over from another app is
 * attached to the card's task, or goes with the comment being written. Text pastes as it did.
 * Compose's `contentReceiver` only hears the `TextFieldState` fields, and these hold their text as
 * values, so the keyboard's pictures come in through the input connection and the clipboard's
 * through the fields' menu.
 */
// @feature:attachments.add
@Stable
class CardPaste(
    /** What files attach to: the task, or a new task's card's key; null: none yet. */
    val item: () -> String?,
    /** Attaches the files to an item; `done` gives the leave to read them back. */
    private val attach: (item: String, uris: List<Uri>, done: () -> Unit) -> Unit,
) {
    /** The comment composer on the card, while it takes files: its item, where it is, and whether it's written in. */
    var composer: String? = null
    var bounds: Rect = Rect.Zero
    var writing by mutableStateOf(false)

    /** Where a drag over the card would go; null: none is over it. */
    var over by mutableStateOf<String?>(null)

    /** What takes files now, or at [at] (a drop's place): the comment being written or dropped on, else the card. */
    fun target(at: Offset? = null): String? = composer?.takeIf { writing || (at != null && bounds.contains(at)) } ?: item()

    /** Attaches [uris]; false (and [done] at once) when there's nowhere for them. */
    fun take(uris: List<Uri>, at: Offset? = null, done: () -> Unit = {}): Boolean {
        val to = target(at)
        if (to == null || uris.isEmpty()) {
            done()
            return false
        }
        attach(to, uris, done)
        return true
    }
}

private val LocalCardPaste = staticCompositionLocalOf<CardPaste?> { null }

/** The files in [clip] that may be attached: another app's `content:` ones. A `file:` path or one of this app's own would hand out its private files. */
internal fun clipFiles(context: Context, clip: ClipData?): List<Uri> = clip?.let { c ->
    (0 until c.itemCount).mapNotNull { i -> c.getItemAt(i).uri?.takeIf { foreignFile(context, it) } }
}.orEmpty()

private fun foreignFile(context: Context, uri: Uri) =
    uri.scheme == "content" && uri.authority?.substringAfterLast('@')?.startsWith(context.packageName) == false

/** Whether the clipboard says it holds more than text (its description only: nothing is read). */
private fun clipboardHasFiles(context: Context): Boolean {
    val d = context.getSystemService(ClipboardManager::class.java)?.primaryClipDescription ?: return false
    return (0 until d.mimeTypeCount).any { !d.getMimeType(it).startsWith("text/") }
}

private fun pasteClipboard(context: Context, paste: CardPaste): Boolean {
    val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip
    return paste.take(clipFiles(context, clip))
}

private val keyboardTakes = arrayOf("image/*", "video/*", "audio/*", "application/*")

/** The card in [content] takes pasted and dropped files: its fields hear the keyboard's pictures ([cardPaste] does the rest). */
@Composable
fun CardPasteArea(
    item: String?,
    attach: (item: String, uris: List<Uri>, done: () -> Unit) -> Unit,
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val now by rememberUpdatedState(item)
    val call by rememberUpdatedState(attach)
    val paste = remember { CardPaste({ now }) { to, uris, done -> call(to, uris, done) } }
    CompositionLocalProvider(LocalCardPaste provides paste) {
        InterceptPlatformTextInput(
            interceptor = { request, next ->
                next.startInputMethod(object : PlatformTextInputMethodRequest {
                    override fun createInputConnection(outAttributes: EditorInfo): InputConnection {
                        val field = request.createInputConnection(outAttributes)
                        EditorInfoCompat.setContentMimeTypes(outAttributes, keyboardTakes)
                        @Suppress("DEPRECATION")
                        return InputConnectionCompat.createWrapper(field, outAttributes) { info, flags, _ ->
                            // Not one of this app's own: its leave isn't even taken.
                            if (!foreignFile(context, info.contentUri)) return@createWrapper false
                            val granted = flags and InputConnectionCompat.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0 &&
                                runCatching { info.requestPermission() }.isSuccess
                            paste.take(listOf(info.contentUri)) { if (granted) runCatching { info.releasePermission() } }
                        }
                    }
                })
            },
            content = content,
        )
    }
}

/**
 * On the card's content: a file dragged over from another app is dropped on it (with the web's
 * words for where it goes), and the fields' menu and Ctrl+V paste a copied file.
 */
@Composable
fun Modifier.cardPaste(): Modifier {
    val paste = LocalCardPaste.current ?: return this
    val context = LocalContext.current
    val activity: Activity? = LocalActivity.current
    val colors = LocalColors.current
    val text = rememberTextMeasurer()
    val forTask = stringResource(R.string.attachment_drop)
    val forComment = stringResource(R.string.attachment_drop_comment)
    val label = stringResource(android.R.string.paste)
    var origin by remember { mutableStateOf(Offset.Zero) }
    val target = remember(paste, activity) {
        object : DragAndDropTarget {
            private fun at(event: DragAndDropEvent) = event.toAndroidDragEvent().let { Offset(it.x, it.y) }

            /** The hint only for what says it's a file (a dragged text stays unmarked). */
            private fun aim(event: DragAndDropEvent) {
                paste.over = if (event.mimeTypes().any { !it.startsWith("text/") }) paste.target(at(event)) else null
            }

            override fun onEntered(event: DragAndDropEvent) = aim(event)
            override fun onMoved(event: DragAndDropEvent) = aim(event)
            override fun onExited(event: DragAndDropEvent) { paste.over = null }
            override fun onEnded(event: DragAndDropEvent) { paste.over = null }

            override fun onDrop(event: DragAndDropEvent): Boolean {
                paste.over = null
                val drag = event.toAndroidDragEvent()
                val uris = clipFiles(context, drag.clipData)
                if (uris.isEmpty()) return false
                val leave = activity?.requestDragAndDropPermissions(drag)
                return paste.take(uris, at(event)) { leave?.release() }
            }
        }
    }
    return this
        .onGloballyPositioned { origin = it.boundsInRoot().topLeft }
        .dragAndDropTarget(shouldStartDragAndDrop = { true }, target = target)
        .appendTextContextMenuComponents {
            if (clipboardHasFiles(context)) item(PasteFiles, label) { close(); pasteClipboard(context, paste) }
        }
        .onPreviewKeyEvent { e ->
            e.type == KeyEventType.KeyDown && e.isCtrlPressed && e.key == Key.V &&
                clipboardHasFiles(context) && pasteClipboard(context, paste)
        }
        .drawWithContent {
            drawContent()
            val to = paste.over ?: return@drawWithContent
            drawRoundRect(colors.muted.copy(alpha = 0.94f), cornerRadius = CornerRadius(12.dp.toPx()))
            val words = text.measure(if (to == paste.composer) forComment else forTask, Type.row.copy(color = colors.foreground))
            drawText(words, topLeft = Offset((size.width - words.size.width) / 2f, (size.height - words.size.height) / 2f))
        }
}

/** On the comment composer of [task]'s card: files pasted while it's written in, or dropped on it, go with the comment. */
@Composable
fun Modifier.commentPaste(task: String, takes: Boolean): Modifier {
    val paste = LocalCardPaste.current ?: return this
    if (!takes) return this
    val item = CommentFiles.itemOf(task)
    DisposableEffect(paste, item) {
        paste.composer = item
        onDispose {
            paste.composer = null
            paste.writing = false
        }
    }
    return this
        .onGloballyPositioned { paste.bounds = it.boundsInRoot() }
        .onFocusChanged { paste.writing = it.hasFocus }
}

private object PasteFiles
