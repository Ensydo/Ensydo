package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * A card that pops from the page header's right edge (the ⋮ menu, a list's View options; the
 * web's in-place menu on phones): under the header's buttons, 12 dp from the side, [width] wide
 * (never wider than the screen less 12 dp each side), on the popover colour with the floating
 * shadow; 200 ms in on the menu curve, 140 ms out. A tap beside it or Back closes it
 * ([onDismiss]); what it holds scrolls when it's taller than the screen, or than the room above
 * the bar's + for a card in a page, which the bar and the + lie over ([aboveBar]). Already [open]
 * when first drawn, it's there without the pop.
 */
@Composable
fun HeaderCard(
    open: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = 252.dp,
    aboveBar: Boolean = false,
    side: Dp = 0.dp,
    scroll: ScrollState = rememberScrollState(),
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalColors.current
    val motion = LocalMotion.current
    val g = remember { Animatable(if (open) 1f else 0f) }
    var shown by remember { mutableStateOf(open) }
    val peek = rememberBackPeek(cardBackStyle())
    LaunchedEffect(open) {
        if (open) {
            shown = true
            peek.settle()
            g.animateTo(1f, motion.tween(EnsydoTokens.duration.menuIn, easing = Ease.Menu))
        } else if (shown) {
            g.animateTo(0f, motion.tween(EnsydoTokens.duration.menuOut, easing = peek.closing))
            shown = false
            peek.reset()
        }
    }
    if (!shown) return
    PeekBack(peek, enabled = open, onBack = onDismiss)
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val bottom = if (aboveBar) Bar.bottom() + Bar.top(LocalBarShape.current) + 8.dp else 12.dp
    val closeLabel = stringResource(R.string.close_menu)
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxSize().tap(role = null, onClick = onDismiss).semantics { contentDescription = closeLabel })
        Column(
            modifier
                .align(Alignment.TopEnd)
                .padding(top = status + 52.dp, start = 12.dp, end = 12.dp + side, bottom = bottom)
                .widthIn(max = width)
                .fillMaxWidth()
                .peekBack(peek, fades = false) { TransformOrigin(1f, 0f) }
                .graphicsLayer {
                    val s = lerpF(0.9f, 1f, g.value)
                    scaleX = s
                    scaleY = s
                    transformOrigin = TransformOrigin(1f, 0f)
                }
                .shadowRoom()
                .graphicsLayer { alpha = g.value * peek.pose.alpha }
                .padding(SHADOW_ROOM)
                .drawShadowBehind(c, 18.dp)
                .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.card))
                .verticalScroll(scroll)
                .padding(6.dp),
            content = content,
        )
    }
}
