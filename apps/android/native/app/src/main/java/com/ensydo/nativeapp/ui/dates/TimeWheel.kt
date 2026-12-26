package com.ensydo.nativeapp.ui.dates

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.rememberHaptics
import java.text.DateFormatSymbols
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.distinctUntilChanged

/** A wheel's row (the web's TimeWheel at phone size). */
internal val ROW = 44.dp

/** Rows above and below the middle one. */
internal const val AROUND = 2

/** How many times a looping wheel's rows are drawn; it's put back in the middle copy at rest. */
private const val COPIES = 41

/**
 * Hours and minutes on wheels, like a phone's alarm clock (the web's `TimeWheel.svelte`): snapped,
 * the middle row is the time. Minutes in 5-minute steps; a 12-hour clock adds an AM/PM wheel.
 * Hours and minutes loop. [onChange] gets the time (`HH:MM`) each time a wheel comes to rest on
 * another row; [onMoving] whether any of its wheels is turning. [band]: draw the middle row's band
 * (off when the caller draws one behind more wheels).
 */
@Composable
fun TimeWheel(
    value: String,
    hours24: Boolean,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    band: Boolean = true,
    onMoving: (Boolean) -> Unit = {},
) {
    val c = LocalColors.current
    val h = value.take(2).toIntOrNull() ?: 9
    val m = value.drop(3).take(2).toIntOrNull() ?: 0
    val hours = remember(hours24) {
        if (hours24) (0..23).map { "%02d".format(Locale.ROOT, it) } else (0..11).map { (if (it == 0) 12 else it).toString() }
    }
    val minutes = remember { (0 until 12).map { "%02d".format(Locale.ROOT, it * 5) } }
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val ampm = remember(locale) { DateFormatSymbols.getInstance(locale).amPmStrings.toList() }
    val hour = if (hours24) h else h % 12
    val minute = ((m + 2) / 5) % 12
    val pm = if (h < 12) 0 else 1
    val now by rememberUpdatedState(Triple(hour, minute, pm))
    fun emit(hr: Int = now.first, mi: Int = now.second, ap: Int = now.third) {
        val h24 = if (hours24) hr else hr + 12 * ap
        onChange("%02d:%02d".format(Locale.ROOT, h24, mi * 5))
    }
    val moving = remember { mutableStateMapOf<String, Boolean>() }
    val tell by rememberUpdatedState(onMoving)
    fun turning(tag: String) = { on: Boolean ->
        val was = moving.values.any { it }
        if (on) moving[tag] = true else moving.remove(tag)
        val now = moving.values.any { it }
        if (now != was) tell(now)
    }
    Box(modifier.fillMaxWidth().height(ROW * (2 * AROUND + 1)), contentAlignment = Alignment.Center) {
        if (band) WheelBand()
        Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Wheel(hours, hour, loop = true, tag = "time-hour", label = stringResource(R.string.time_hour), onMoving = turning("time-hour")) { emit(hr = it) }
            Txt(":", Type.sheetTitle, c.foreground, Modifier.padding(horizontal = 6.dp))
            Wheel(minutes, minute, loop = true, tag = "time-minute", label = stringResource(R.string.time_minute), onMoving = turning("time-minute")) { emit(mi = it) }
            if (!hours24) {
                Wheel(ampm, pm, loop = false, tag = "time-ampm", Modifier.padding(start = 12.dp), label = stringResource(R.string.time_ampm), onMoving = turning("time-ampm")) { emit(ap = it) }
            }
        }
    }
}

/** The middle row's band behind a row of wheels: [ROW] high, the width of what it's in. */
@Composable
internal fun WheelBand() {
    Box(
        Modifier
            .fillMaxWidth()
            .height(ROW)
            .background(LocalColors.current.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)),
    )
}

/**
 * A wheel to TalkBack: one control named [label] with the picked value, which a swipe up or down
 * (or the volume keys) turns by a row. Its rows aren't read on their own.
 */
internal fun Modifier.wheelSemantics(label: String, values: List<String>, index: Int, onPick: (Int) -> Unit): Modifier = clearAndSetSemantics {
    contentDescription = label
    stateDescription = values.getOrElse(index) { "" }
    val last = values.lastIndex
    progressBarRangeInfo = ProgressBarRangeInfo(index.toFloat(), 0f..last.toFloat(), (last - 1).coerceAtLeast(0))
    setProgress { to ->
        // (A step on a wheel of two is a twentieth: any change goes at least one row on.)
        val i = when {
            to > index -> maxOf(to.roundToInt(), index + 1)
            to < index -> minOf(to.roundToInt(), index - 1)
            else -> index
        }.coerceIn(0, last)
        if (i != index) onPick(i)
        i != index
    }
}

/**
 * One snapped column of [labels] (the web's `PickWheel` column): the middle row is picked, [onPick]
 * gets its index when it comes to rest on another. [loop]: it goes round. [label]: what a screen
 * reader calls it. [onMoving]: whether it's turning (false again once it has picked).
 */
@Composable
internal fun Wheel(
    labels: List<String>,
    index: Int,
    loop: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    width: Dp = 64.dp,
    label: String,
    onMoving: (Boolean) -> Unit = {},
    onPick: (Int) -> Unit,
) {
    val c = LocalColors.current
    val haptics = rememberHaptics()
    val n = labels.size
    val base = if (loop) n * (COPIES / 2) else 0
    val total = if (loop) n * COPIES else n
    val state = rememberLazyListState(initialFirstVisibleItemIndex = base + index)
    val rowPx = with(LocalDensity.current) { ROW.toPx() }
    val middle by remember { derivedStateOf { state.firstVisibleItemIndex + if (state.firstVisibleItemScrollOffset > rowPx / 2) 1 else 0 } }
    val current by rememberUpdatedState(index)
    val pick by rememberUpdatedState(onPick)
    val tell by rememberUpdatedState(onMoving)

    // A tick as each row passes the middle.
    LaunchedEffect(state) {
        snapshotFlow { middle }.distinctUntilChanged().collect { if (state.isScrollInProgress) haptics.tick() }
    }
    // At rest: the row in the middle is picked, and a looping wheel goes back to its middle copy.
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress }.distinctUntilChanged().collect { moving ->
            if (moving) {
                tell(true)
                return@collect
            }
            val i = middle % n
            if (loop && middle != base + i) state.scrollToItem(base + i)
            if (i != current) pick(i)
            tell(false)
        }
    }
    DisposableEffect(Unit) { onDispose { tell(false) } }
    // Follows the value (picked elsewhere) while nobody turns it.
    LaunchedEffect(index) {
        if (!state.isScrollInProgress && middle % n != index) state.scrollToItem(base + index)
    }
    LazyColumn(
        state = state,
        flingBehavior = rememberSnapFlingBehavior(state),
        contentPadding = PaddingValues(vertical = ROW * AROUND),
        modifier = modifier
            .width(width)
            .height(ROW * (2 * AROUND + 1))
            .testTag(tag)
            .wheelSemantics(label, labels, index) { pick(it) },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        items(total) { k ->
            val on = k == middle
            Box(Modifier.height(ROW).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Txt(labels[k % n], if (on) Type.sheetTitle else Type.input, if (on) c.foreground else c.mutedForeground)
            }
        }
    }
}
