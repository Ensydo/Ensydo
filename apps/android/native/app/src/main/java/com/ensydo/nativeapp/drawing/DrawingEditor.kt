package com.ensydo.nativeapp.drawing

import android.content.Context
import android.webkit.WebView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.viewinterop.AndroidView
import com.ensydo.nativeapp.AttachActions
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.Viewing
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LoadFailed
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.LoadingSpinner
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.ViewerActions
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.lucide.Download
import com.ensydo.nativeapp.ui.lucide.Share2
import com.ensydo.nativeapp.ui.lucide.Trash2

/** The drawing editor, full screen: [v] in its WebView under a bar. [onLeave] saves and closes; [onCannotShow] when it can't be opened here. */
// @feature:attachments.drawing
@Composable
internal fun DrawingEditor(v: Viewing.Drawing, actions: ViewerActions, onLeave: () -> Unit, onCannotShow: () -> Unit) {
    val session = v.session
    val state by session.state.collectAsState()
    val changed by session.changed.collectAsState()
    val generation by session.generation.collectAsState()
    val dark = LocalColors.current.dark
    val lang = LocalConfiguration.current.locales[0].language
    LaunchedEffect(session) { session.closes.collect { onLeave() } }
    // With something drawn, the editor stays until it's closed, which saves it.
    LaunchedEffect(state) { if (state == DrawingSession.State.Failed && !changed && !session.fresh) onCannotShow() }
    DrawingFrame(v.name, state, changed, session.readOnly, onLeave, actions.takeUnless { session.fresh }) {
        key(generation) {
            val context = LocalContext.current
            val page = remember { v.page(context, lang, dark) }
            if (page != null) {
                LaunchedEffect(page, dark) { page.theme(dark) }
                DisposableEffect(page) { onDispose { page.detach(context) } }
                AndroidView({ c: Context -> page.attach(c) }, Modifier.fillMaxSize().testTag("drawing-page"), onRelease = { _: WebView -> })
            }
        }
    }
}

/** The editor, drawn: its bar in the app's colours (the drawing's paper is the theme's too) and the page ([content]) below it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DrawingFrame(
    name: String,
    state: DrawingSession.State,
    changed: Boolean,
    readOnly: Boolean,
    onLeave: () -> Unit,
    /** Null: a new drawing, with nothing to share or remove until it's saved. */
    actions: ViewerActions?,
    content: @Composable () -> Unit,
) {
    val c = LocalColors.current
    Column(Modifier.fillMaxSize().background(c.background).testTag("drawing-editor")) {
        TopAppBar(
            title = {
                Column {
                    Text(name.removeSuffix(AttachActions.DRAWING_END), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Type.sheetTitle)
                    val note = when {
                        readOnly -> R.string.drawing_view_only
                        changed -> R.string.drawing_saves_on_close
                        else -> null
                    }
                    if (note != null) Txt(stringResource(note), Type.xs, c.mutedForeground, Modifier.testTag("drawing-note"))
                }
            },
            navigationIcon = {
                val close = stringResource(if (changed) R.string.drawing_save_close else R.string.drawing_close)
                IconButton(onClick = onLeave, modifier = Modifier.testTag("drawing-close").semantics { contentDescription = close }) {
                    Ico(LucidePaths.ArrowLeft, c.foreground)
                }
            },
            actions = {
                if (actions == null) return@TopAppBar
                val share = stringResource(R.string.attachment_share)
                val download = stringResource(R.string.attachment_download)
                IconButton(onClick = actions.onShare, modifier = Modifier.testTag("viewer-share").semantics { contentDescription = share }) {
                    Ico(LucidePaths.Share2, c.foreground)
                }
                IconButton(onClick = actions.onDownload, modifier = Modifier.testTag("viewer-download").semantics { contentDescription = download }) {
                    Ico(LucidePaths.Download, c.foreground)
                }
                actions.onRemove?.let { onRemove ->
                    val remove = stringResource(R.string.attachment_remove)
                    IconButton(onClick = onRemove, modifier = Modifier.testTag("viewer-remove").semantics { contentDescription = remove }) {
                        Ico(LucidePaths.Trash2, c.foreground)
                    }
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = c.background, titleContentColor = c.foreground),
        )
        // Above the keyboard: a text is typed on the canvas.
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))) {
            content()
            if (state == DrawingSession.State.Failed) LoadFailed()
            if (state == DrawingSession.State.Loading) {
                val loading = stringResource(R.string.drawing_loading)
                Box(Modifier.fillMaxSize().background(c.background), contentAlignment = Alignment.Center) {
                    LoadingSpinner(Modifier.testTag("drawing-loading").semantics { contentDescription = loading })
                }
            }
        }
    }
}
