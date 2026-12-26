package com.ensydo.nativeapp.screens.settings

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.feedback.FeedbackShot
import com.ensydo.nativeapp.feedback.FeedbackShots
import com.ensydo.nativeapp.feedback.ownTexts
import com.ensydo.nativeapp.feedback.toAreas
import com.ensydo.nativeapp.feedback.toDoubles
import com.ensydo.nativeapp.feedback.viewShot
import com.ensydo.nativeapp.picture.Affine
import com.ensydo.nativeapp.picture.Area
import com.ensydo.nativeapp.picture.PictureEdit
import com.ensydo.nativeapp.picture.PictureEditor
import com.ensydo.nativeapp.picture.PicturePaint
import com.ensydo.nativeapp.picture.PictureSource
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.QuietAction
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import java.io.File
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How tall the picture is in the form. */
private val THUMB = 104.dp

/** The longest side the black-out editor draws as it is. */
private const val WHOLE = 8192

/**
 * Send feedback's screenshot: Take screenshot takes the view under the sheet, the user's text greyed
 * out, and opens it full screen (nothing is added before Done); Add screenshot picks one from the
 * phone. Then it shows as it goes, to black private parts out ([BlackOut]) or to take off again.
 * [words] are the user's own, greyed out whatever they say ([ownTexts]). [onBusy] while a copy is being made: Send waits for it.
 */
// @feature:feedback.screenshot-redact
// @feature:feedback.screenshot-take
@Composable
internal fun FeedbackScreenshot(shot: FeedbackShot?, words: () -> Set<String>, enabled: Boolean, onBusy: (Boolean) -> Unit, onChange: (FeedbackShot?) -> Unit) {
    val c = LocalColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val changed by rememberUpdatedState(onChange)
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf(false) }
    var notCovered by remember { mutableStateOf(false) }
    /** Picked and not read yet: kept, so turning the phone meanwhile doesn't lose it. */
    var picked by rememberSaveable { mutableStateOf<Uri?>(null) }
    /** Taken, and in the editor before its first Done: not the form's yet. */
    var taken by rememberSaveable(stateSaver = FeedbackShot.Saver) { mutableStateOf(null) }
    var taking by remember { mutableStateOf(false) }
    var notTaken by remember { mutableStateOf(false) }
    val activity = LocalActivity.current
    /** Makes a copy off the main thread; the form's Send waits. */
    suspend fun make(copy: () -> FeedbackShot?): FeedbackShot? {
        busy = true
        onBusy(true)
        return try {
            withContext(Dispatchers.IO) { copy() }
        } finally {
            busy = false
            onBusy(false)
        }
    }
    LaunchedEffect(picked) {
        val uri = picked ?: return@LaunchedEffect
        val made = make { FeedbackShots.pick(context, uri) }
        failed = made == null
        if (made != null) changed(made)
        picked = null
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            failed = false
            picked = uri
        }
    }
    fun take() {
        failed = false
        notTaken = false
        taking = true
        scope.launch {
            try {
                val own = withContext(Dispatchers.IO) { ownTexts(activity!!.resources, words()) }
                // (Drawing the window is the main thread's alone.)
                val view = viewShot(activity!!, own)
                // Kept going when the form closes meanwhile, so nothing taken stays behind.
                val made = view?.let { v -> withContext(NonCancellable) { make { FeedbackShots.take(context, v) } } }
                if (isActive) {
                    taken = made
                    notTaken = made == null
                } else if (made != null) withContext(NonCancellable + Dispatchers.IO) { FeedbackShots.drop(made) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                notTaken = true
            } catch (_: OutOfMemoryError) {
                notTaken = true
            } finally {
                taking = false
            }
        }
    }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (shot == null) {
            val free = enabled && !busy && !taking
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (activity != null) QuietAction(stringResource(R.string.feedback_take_screenshot), "feedback-take-screenshot", enabled = free) { take() }
                QuietAction(stringResource(R.string.feedback_add_screenshot), "feedback-add-screenshot", enabled = free) {
                    notTaken = false
                    pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
            }
            if (activity != null) Txt(stringResource(R.string.feedback_take_hint), Type.meta, c.mutedForeground, maxLines = 4)
        } else {
            // (Per copy: the one before never shows for this one, without what's now black.)
            val picture by key(shot.sent) {
                produceState<ImageBitmap?>(null) {
                    val read = withContext(Dispatchers.IO) { thumbnail(shot.sent) }
                    // The phone cleared the cache: it can't go any more.
                    if (read == null) { failed = true; changed(null) } else value = read
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                val name = stringResource(R.string.feedback_screenshot)
                PressBox(
                    onClick = { editing = true },
                    enabled = enabled && !busy,
                    modifier = Modifier.height(THUMB).testTag("feedback-screenshot").semantics { contentDescription = name },
                    shape = RoundedCornerShape(EnsydoTokens.radius.control),
                    fill = c.fillQuiet,
                ) {
                    picture?.let { Image(it, null, Modifier.height(THUMB).widthIn(max = 160.dp).testTag("feedback-screenshot-picture"), contentScale = ContentScale.Fit) }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    QuietAction(stringResource(R.string.feedback_redact), "feedback-redact", enabled = enabled && !busy) { editing = true }
                    QuietAction(stringResource(R.string.feedback_remove_screenshot), "feedback-screenshot-remove", enabled = enabled && !busy) {
                        changed(null)
                        scope.launch(Dispatchers.IO) { FeedbackShots.drop(shot) }
                    }
                }
            }
        }
        if (failed) Txt(stringResource(R.string.feedback_screenshot_failed), Type.meta, c.destructive, Modifier.announced().testTag("feedback-screenshot-failed"), maxLines = 3)
        if (notTaken) Txt(stringResource(R.string.feedback_take_failed), Type.meta, c.destructive, Modifier.announced().testTag("feedback-take-failed"), maxLines = 3)
    }
    val open = taken ?: shot?.takeIf { editing }
    if (open != null) {
        BlackOut(
            open, busy, notCovered,
            onLeave = {
                editing = false
                notCovered = false
                taken?.let { left -> scope.launch(NonCancellable + Dispatchers.IO) { FeedbackShots.drop(left) } }
                taken = null
            },
        ) { boxes, showText ->
            notCovered = false
            scope.launch {
                // Kept going when the phone turns meanwhile: a copy nobody has isn't left behind.
                val made = withContext(NonCancellable) { make { FeedbackShots.blackOut(open, boxes, showText) } }
                if (!isActive) {
                    if (made != null) withContext(NonCancellable + Dispatchers.IO) { File(made.sent).delete() }
                    return@launch
                }
                if (made == null) {
                    // The editor stays, with the parts: closed, the picture without them would look ready to send.
                    notCovered = true
                    return@launch
                }
                changed(made)
                editing = false
                taken = null
                withContext(NonCancellable + Dispatchers.IO) { if (open.sent.isNotEmpty()) File(open.sent).delete() }
            }
        }
    }
}

/**
 * The screenshot full screen, in the picture editor: a drag blacks a part out; only that copy goes.
 * One the app took has Show task and list text there, off at first. [failed]: it couldn't be made, said there.
 */
// @feature:feedback.screenshot-redact
// @feature:feedback.screenshot-take
@Composable
private fun BlackOut(shot: FeedbackShot, busy: Boolean, failed: Boolean, onLeave: () -> Unit, onDone: (List<Area>, Boolean) -> Unit) {
    val edit = rememberSaveable(
        shot.source,
        saver = listSaver(save = { listOf(it.blackedOut.toDoubles()) }, restore = { PictureEdit(shot.width, shot.height, shot.boxes, it[0].toAreas()) }),
    ) { PictureEdit(shot.width, shot.height, shot.boxes) }
    val readable = remember(shot.source) { FeedbackShots.readable(shot) }
    var wanted by rememberSaveable(shot.source) { mutableStateOf(shot.showText) }
    // (Android stopped the app since: only the greyed-out one is left.)
    val showText = wanted && readable != null
    // Per picture: the one with the text never stays while the switch says greyed out.
    val paint by key(showText) {
        produceState<PicturePaint?>(null, shot.source) {
            val read = withContext(Dispatchers.IO) {
                runCatching {
                    if (showText) readable.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.let { PictureSource(it, Affine(1.0, 0.0, 0.0, 1.0, 0.0, 0.0), it.width, it.height) }
                    // Whole, so a long screenshot's text can be read zoomed in.
                    else PictureSource.decode(File(shot.source)) { w, h -> if (max(w, h) <= WHOLE) 1 else PictureSource.sample(w, h, WHOLE / 2, WHOLE / 2) }
                }.getOrNull()
            }
            if (read == null) onLeave() else value = PicturePaint(read)
        }
    }
    val hint = stringResource(
        when {
            failed -> R.string.feedback_redact_failed
            shot.taken && !showText -> R.string.feedback_redact_hint_greyed
            else -> R.string.feedback_redact_hint
        },
    )
    Dialog(
        onDismissRequest = { if (!busy) edit.leave(onLeave) },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        Box(Modifier.fillMaxSize().background(Color.Black).semantics { testTagsAsResourceId = true }) {
            PictureEditor(
                edit, paint, onLeave = { if (!busy) onLeave() }, hint = hint,
                below = if (readable == null) null else {
                    { SwitchRow(stringResource(R.string.feedback_show_text), showText, "feedback-show-text", enabled = !busy) { wanted = it } }
                },
            ) {
                // (Not before the picture that would go is there to see.)
                if (!busy && paint != null) { if (edit.changed || shot.sent.isEmpty() || showText != shot.showText) onDone(edit.blackedOut, showText) else onLeave() }
            }
        }
    }
}

/** [path]'s picture, no bigger than the form shows it; null when it's gone. */
private fun thumbnail(path: String): ImageBitmap? = runCatching {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, o)
    BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = PictureSource.sample(o.outWidth, o.outHeight, 480, 480) })?.asImageBitmap()
}.getOrNull()
