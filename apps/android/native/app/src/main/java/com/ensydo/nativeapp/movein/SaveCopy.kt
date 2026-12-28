package com.ensydo.nativeapp.movein

import android.content.ActivityNotFoundException
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.backup.backupName
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyBody
import com.ensydo.nativeapp.ui.account.NewRecoveryKeyState
import com.ensydo.nativeapp.ui.account.RecoveryKeyActionsVm
import com.ensydo.nativeapp.ui.rememberHeld
import com.ensydo.nativeapp.ui.SheetLook

/** "Save a copy" under way ([OldSave]), or how it ended. */
sealed interface Copying {
    /** Nothing else can be done meanwhile. */
    sealed interface Busy : Copying

    data object Reading : Busy

    /** Its recovery key was never shown: noted first, since nothing else opens the file. */
    data class Key(val state: NewRecoveryKeyState) : Busy

    /** Ready: where to? */
    data object Ask : Busy

    /** The system's picker is open. (A rotation doesn't open another.) */
    data object Picking : Busy
    data object Writing : Busy

    /** Cancelled: what's under way ends first. */
    data object Stopping : Busy

    /** [left]: how much of the old data isn't in it. [newKey]: only the key they just noted opens it. */
    data class Saved(val left: Long, val newKey: Boolean = false) : Copying
    data object Failed : Copying
    data object NoSpace : Copying
}

/** The system's save picker, once the copy is ready for it. */
@Composable
internal fun CopyPicker(vm: MoveInViewModel, copying: Copying?) {
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip"), vm::picked)
    LaunchedEffect(copying) {
        if (copying != Copying.Ask) return@LaunchedEffect
        vm.asked()
        try {
            picker.launch(backupName())
        } catch (e: ActivityNotFoundException) {
            Log.w("EnsydoMove", "no save picker")
            vm.noPicker()
        }
    }
}

/** In the failed move's place while the copy is made. */
@Composable
internal fun CopyRuns(copying: Copying.Busy, progress: () -> Float, on: MoveInActions) {
    val c = LocalColors.current
    val title = stringResource(R.string.move_in_copy_title)
    Says(title, stringResource(R.string.move_in_copy_text))
    val size = Modifier.size(28.dp).semantics { contentDescription = title }.testTag("move-in-copying")
    if (copying == Copying.Reading) {
        CircularProgressIndicator(progress, size, color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
    } else if (copying == Copying.Writing || copying == Copying.Stopping) {
        CircularProgressIndicator(size, color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
    }
    if (copying == Copying.Reading) {
        Spacer(Modifier.height(24.dp))
        TextButton(on.onCopyCancel, Modifier.testTag("move-in-copy-cancel")) { Text(stringResource(R.string.action_cancel), color = c.mutedForeground) }
    }
    EnsydoSheet(visible = copying is Copying.Key, onDismiss = on.onCopyCancel, dismissible = false, look = SheetLook.Tiles) {
        val shown = rememberHeld(copying is Copying.Key, copying)
        if (shown is Copying.Key) {
            NewRecoveryKeyBody(
                shown.state,
                stringResource(R.string.local_only_here),
                RecoveryKeyActionsVm(onNew = {}, onSave = on.onCopyKey, onClose = on.onCopyCancel),
                desc = stringResource(R.string.local_backup_key_desc),
                save = stringResource(R.string.local_backup_key_saved),
                onCancel = on.onCopyCancel,
            )
        }
    }
}

/** The copy is saved: what opens it, and what isn't in it. */
@Composable
internal fun CopySaved(saved: Copying.Saved) {
    val opens = stringResource(if (saved.newKey) R.string.move_in_copy_done_new_key else R.string.move_in_copy_done_text)
    if (saved.left == 0L) {
        Says(stringResource(R.string.move_in_copy_done_title), opens)
        return
    }
    val c = LocalColors.current
    Txt(stringResource(R.string.move_in_copy_done_title), Type.title, c.foreground, Modifier.fillMaxWidth().semantics { heading() }.testTag("move-in-title"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(8.dp))
    Txt(counted(R.plurals.move_in_copy_left, saved.left), Type.body, c.foreground, Modifier.fillMaxWidth().testTag("move-in-copy-left"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(8.dp))
    Txt(opens, Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
    Spacer(Modifier.height(48.dp))
}
