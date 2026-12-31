package com.ensydo.nativeapp.notes

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.ViewerFrame
import com.ensydo.nativeapp.ui.OwnWindow
import com.ensydo.nativeapp.ui.rememberViewerSwipe
import com.ensydo.nativeapp.ui.zoomable

/** A diagram full size over everything, in the attachments' viewer (the web's `DiagramView` opens its pictures' viewer). */
// @feature:tasks.description-diagrams
@Composable
internal fun DiagramViewer(drawn: DiagramResult.Drawn, onClose: () -> Unit) {
    OwnWindow()
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DiagramViewerContent(drawn, onClose)
    }
}

/**
 * What [DiagramViewer] shows: the diagram as large as the screen allows, up to twice its own size,
 * on the card's colour, which its lines and words were drawn for (the frame is black in both themes).
 */
@Composable
internal fun DiagramViewerContent(drawn: DiagramResult.Drawn, onClose: () -> Unit) {
    val card = LocalColors.current.taskCard
    val name = stringResource(R.string.diagram)
    // Swiped up or down to close, as a picture is.
    val swipe = rememberViewerSwipe()
    ViewerFrame(name, onClose, actions = null, swipe, fades = true) {
        // Named where its actions and the focus are.
        Box(Modifier.fillMaxSize().zoomable(swipe, onClose).semantics { contentDescription = name }.safeDrawingPadding(), contentAlignment = Alignment.Center) {
            Image(
                drawn.image,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .sizeIn(maxWidth = (drawn.widthDp * LARGEST).dp, maxHeight = (drawn.heightDp * LARGEST).dp)
                    .aspectRatio(drawn.widthDp / drawn.heightDp)
                    .background(card)
                    .testTag("diagram-viewer-picture"),
            )
        }
    }
}

/** How much larger than its own size a diagram opens at most (the web's `diagramPicture`). */
private const val LARGEST = 2f
