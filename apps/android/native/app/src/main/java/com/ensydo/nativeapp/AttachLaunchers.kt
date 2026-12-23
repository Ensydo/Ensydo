package com.ensydo.nativeapp

import android.app.Activity
import android.content.ActivityNotFoundException
import androidx.activity.ComponentActivity
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.lifecycleScope
import com.ensydo.nativeapp.core.KeptFile
import com.ensydo.nativeapp.core.TakenFiles.Pending.Kind
import com.ensydo.nativeapp.ui.AttachTaking
import kotlinx.coroutines.launch

/**
 * The attach button's other apps (the camera app, Google's document scanner, the Photo Picker,
 * Files) and the kept files' "Save as" (before Android 10), registered with the activity when
 * it's made, not with the card: the activity may be made anew while the other app is in front
 * (a rotation, a theme change, or the process ended for memory), and the card with it, so only a
 * launcher the activity registers in `onCreate` gets the result back. What each was started for
 * (the task, the photo's file) is [AttachActions.expect]'s record on disk, so the result reaches
 * its task even in a new process. [actions] is the app's, read when a result comes.
 */
class AttachLaunchers(private val activity: ComponentActivity, private val actions: () -> AttachActions) {
    private fun now() = System.currentTimeMillis()

    private val camera = activity.registerForActivityResult(ActivityResultContracts.TakePicture()) { ok -> actions().photoTaken(ok, now()) }
    private val photos = activity.registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { actions().picked(true, it, now()) }
    private val files = activity.registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { actions().picked(false, it, now()) }
    private val scanner = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        when (r.resultCode) {
            // Left without a scan: nothing to say.
            Activity.RESULT_CANCELED -> actions().scanLeft()
            Activity.RESULT_OK -> Scanner.pdf(r.data)?.let { actions().scanned(it, now()) } ?: actions().scanFailed()
            // The scanner's own error (a model it couldn't load, …).
            else -> actions().scanFailed()
        }
    }

    /** The kept file a "Save as" was started for (before Android 10); the app's, so it outlives a rotation. */
    private val saveAs = activity.registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val path = actions().savingAs ?: return@registerForActivityResult
        actions().savingAs = null
        if (uri != null) actions().saveTo(path, uri)
    }

    // @feature:attachments.camera-scan
    /** What the card of [item] (a task) starts; [draw]: a new drawing, in the app itself. */
    fun taking(item: String, draw: (() -> Unit)? = null) = AttachTaking(
        takePhoto = { photo(item) },
        choosePhotos = { start(item, Kind.Photos) { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) } },
        chooseFiles = { start(item, Kind.Files) { files.launch(arrayOf("*/*")) } },
        scan = { start(item, Kind.Scan) { scan() } },
        draw = draw,
    )

    /** Keeps a copy of the kept [file] in Downloads (Android 10 on), else where the user picks. */
    fun save(file: KeptFile) {
        val a = actions()
        if (com.ensydo.nativeapp.core.Downloads.direct) return a.save(file.path)
        a.savingAs = file.path
        try {
            saveAs.launch(file.name)
        } catch (_: ActivityNotFoundException) {
            a.savingAs = null
            a.saveFailed(file.path)
        }
    }

    private fun photo(item: String) {
        activity.lifecycleScope.launch {
            // No file for it (a full disk): the camera doesn't start.
            val uri = actions().expect(item, Kind.Photo, now()) ?: return@launch actions().photoFileFailed(item)
            runCatching { camera.launch(uri) }.onFailure { actions().cameraFailed() }
        }
    }

    private fun scan() {
        Scanner.start(activity, { sender ->
            runCatching { scanner.launch(IntentSenderRequest.Builder(sender).build()) }.onFailure { actions().scanFailed() }
        }, { actions().scanFailed() })
    }

    /** Notes what [kind] is started for (off the main thread), then [launch]es it. */
    private fun start(item: String, kind: Kind, launch: () -> Unit) {
        activity.lifecycleScope.launch {
            // Not noted (a full disk): its result couldn't find the task, so it doesn't start.
            if (actions().expect(item, kind, now()) == null) {
                if (kind == Kind.Scan) actions().scanFailedFor(item) else actions().unreadable(item)
                return@launch
            }
            try {
                launch()
            } catch (_: ActivityNotFoundException) {
                if (kind == Kind.Scan) actions().scanFailed() else actions().picked(kind == Kind.Photos, emptyList(), now())
            }
        }
    }
}

/** The activity's [AttachLaunchers]; none in previews and tests, where the card offers no camera or scanner. */
val LocalAttachLaunchers = staticCompositionLocalOf<AttachLaunchers?> { null }
