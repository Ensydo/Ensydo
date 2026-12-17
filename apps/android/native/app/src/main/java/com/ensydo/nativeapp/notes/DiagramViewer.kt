package com.ensydo.nativeapp.notes

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide
import com.ensydo.nativeapp.ui.tokens.Spacing
import me.saket.telephoto.zoomable.ZoomSpec
import me.saket.telephoto.zoomable.ZoomableContentLocation
import me.saket.telephoto.zoomable.rememberZoomableState
import me.saket.telephoto.zoomable.zoomable

/**
 * A diagram full size over everything (the web's pictures viewer, which `DiagramView` opens): at
 * its own size, or shrunk to fit the screen; pinch, double-tap and drag zoom and move it (Telephoto),
 * Back or the close button close it.
 */
// @feature:tasks.description-diagrams
@Composable
internal fun DiagramViewer(drawn: DiagramResult.Drawn, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DiagramViewerContent(drawn, onClose)
    }
}

/** What [DiagramViewer] shows, filling its window. */
@Composable
internal fun DiagramViewerContent(drawn: DiagramResult.Drawn, onClose: () -> Unit) {
    val c = LocalColors.current
    val zoom = rememberZoomableState(zoomSpec = ZoomSpec(maxZoomFactor = MAX_ZOOM))
    zoom.setContentLocation(
        ZoomableContentLocation.scaledInsideAndCenterAligned(Size(drawn.image.width.toFloat(), drawn.image.height.toFloat())),
    )
    Box(Modifier.fillMaxSize().background(c.background).testTag("diagram-viewer")) {
        Image(
            drawn.image,
            contentDescription = stringResource(R.string.diagram),
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(Spacing.spacing * 4)
                .zoomable(zoom)
                .testTag("diagram-viewer-picture"),
            contentScale = ContentScale.Inside,
        )
        val close = stringResource(R.string.viewer_close)
        IconButton(
            onClick = onClose,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .safeDrawingPadding()
                .padding(Spacing.spacing * 2)
                .semantics { contentDescription = close }
                .testTag("diagram-viewer-close"),
        ) {
            Icon(lucide(LucidePaths.X), contentDescription = null, tint = c.foreground)
        }
    }
}

/** How far a diagram zooms in past its own size. */
private const val MAX_ZOOM = 4f
