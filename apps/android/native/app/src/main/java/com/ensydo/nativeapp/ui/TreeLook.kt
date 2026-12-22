package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * How Browse shows an area's lists as belonging to it, until one is picked ([DevSwitches.ListTree]):
 * [indent] the lists' step in, [surface] each area on a surface of its own, [heading] its name's look.
 */
enum class TreeLook(val indent: Dp = 0.dp, val surface: Boolean = false, val heading: Heading = Heading.Quiet) {
    /** Today's: the lists flush under a small grey heading. */
    Flush,
    StepIn(indent = STEP),
    Surface(surface = true),
    Headline(heading = Heading.Large),
    StepInk(indent = STEP, heading = Heading.Ink),
    ;

    enum class Heading(val type: TextStyle, val ink: Boolean, val above: Dp) {
        Quiet(Type.label, ink = false, above = 6.dp),
        Ink(Type.rowSemibold, ink = true, above = 6.dp),
        Large(Type.section, ink = true, above = 14.dp),
    }
}

private val STEP = 16.dp

/** The look picked on this device. */
@Composable
fun treeLook(): TreeLook = when (devPick(DevSwitches.ListTree)) {
    "A" -> TreeLook.StepIn
    "B" -> TreeLook.Surface
    "C" -> TreeLook.Headline
    "D" -> TreeLook.StepInk
    else -> TreeLook.Flush
}

/** An area's heading and lists, on their own surface where [look] has one. */
@Composable
internal fun AreaGroup(look: TreeLook, content: @Composable () -> Unit) {
    if (!look.surface) return content()
    val c = LocalColors.current
    Column(
        Modifier
            .padding(top = 8.dp)
            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.item))
            .padding(bottom = 4.dp)
            .testTag("area-surface"),
    ) { content() }
}
