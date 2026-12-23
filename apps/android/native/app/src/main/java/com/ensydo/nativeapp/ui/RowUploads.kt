package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.FilesHub
import com.ensydo.nativeapp.core.Upload
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map

/** The files on their way to the tasks (the app's [FilesHub.uploads]); none where no app provides them (previews, tests). */
val LocalUploads = staticCompositionLocalOf<StateFlow<List<Upload>>> { MutableStateFlow(emptyList()) }

// @feature:attachments.upload-progress
/**
 * How far the files on their way to task [id] are together, 0 to 1, or null when none are (the
 * web's `uploadProgress`): what its row's ring shows once its card is closed (c0Z8SoSs). Each row
 * follows only its own share, so an upload's progress recomposes only its row, and only when the
 * share changes.
 */
@Composable
internal fun rowUpload(id: String): Float? {
    val uploads = LocalUploads.current
    val coming = remember(uploads, id) { uploads.map { FilesHub.progress(it, id) }.distinctUntilChanged() }
    return coming.collectAsState(remember(uploads, id) { FilesHub.progress(uploads.value, id) }).value
}

// @feature:attachments.upload-progress
/** The row's ring of files still on their way, filling as they go: small and quiet like the marks beside it (TaskRow.svelte's `row-upload`). */
@Composable
internal fun RowUploadRing(fraction: Float, color: Color) {
    val label = stringResource(R.string.attachments_uploading)
    CircularProgressIndicator(
        // A sliver from the start, so it reads as a ring under way.
        { fraction.coerceIn(0.04f, 1f) },
        Modifier.size(10.dp).testTag("row-upload").semantics { contentDescription = label },
        color = color.copy(alpha = 0.6f),
        trackColor = color.copy(alpha = 0.18f),
        strokeWidth = 1.5.dp,
        strokeCap = StrokeCap.Round,
    )
}
