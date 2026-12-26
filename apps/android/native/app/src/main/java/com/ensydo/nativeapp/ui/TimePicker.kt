package com.ensydo.nativeapp.ui

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.dates.wheelSemantics
import java.time.LocalTime
import android.content.Context
import androidx.compose.runtime.rememberCoroutineScope
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter

/*
 * Picking a time (`TimePanel.svelte` on a phone, our own: docs/components.md): the common times in
 * one tap, wheels for the rest (5-minute steps, every minute with Exact), then Set. A time is
 * "HH:MM", as the core stores it; shown in the 12- or 24-hour clock Settings › General picked
 * ([is24Hour]: the phone's, unless set).
 */

/** "HH:MM" in the locale's words on the picked clock ("7:30 AM", "07:30"). */
@Composable
fun timeLabel(time: String): String {
    val locale = LocalConfiguration.current.locales[0]
    val h24 = is24Hour()
    val format = remember(locale, h24) {
        // (A pattern java.time can't read, as a day period some languages use: the locale's short time.)
        runCatching { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, if (h24) "Hm" else "hm"), locale) }
            .getOrElse { DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale) }
    }
    return runCatching { LocalTime.parse(time).format(format) }.getOrDefault(time)
}


private val SUGGESTED = listOf("09:00", "12:00", "15:00", "18:00", "20:00")

// The core reads "HH:mm" in ASCII digits, whatever the phone's language writes numbers in.
private fun hhmm(h: Int, m: Int) = String.format(Locale.ROOT, "%02d:%02d", h, m)

/** The last time of each kind set on this device (`lastTime`, okRsmOtR): where the next picker starts. */
object LastTimes {
    private fun prefs(context: Context) = context.getSharedPreferences("times", Context.MODE_PRIVATE)

    suspend fun of(context: Context, kind: String): String? =
        withContext(Dispatchers.IO) { prefs(context).getString(kind, null) }

    suspend fun remember(context: Context, kind: String, time: String) =
        withContext(Dispatchers.IO) { prefs(context).edit().putString(kind, time).apply() }
}

/**
 * A time of [kind] (`reminder`, …): [onPick] gets it on Set. Starts at the last of its kind set
 * on this device, else 9:00.
 */
// @feature:habits.reminders
@Composable
fun TimePicker(kind: String, onPick: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var draft by rememberSaveable { mutableStateOf("09:00") }
    var exact by rememberSaveable { mutableStateOf(false) }
    // Read off the main thread: the wheels turn to it, unless a time was picked already.
    var touched by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(kind) {
        val last = LastTimes.of(context, kind)
        if (last != null && !touched && Regex("\\d{2}:\\d{2}").matches(last)) {
            draft = last
            exact = last.takeLast(2).toInt() % 5 != 0
        }
    }
    val exactly = stringResource(R.string.time_exact)
    val h = draft.take(2).toInt()
    val m = draft.takeLast(2).toInt()
    Column(modifier.testTag("time-picker"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Suggested(draft) {
            touched = true
            draft = it
        }
        Wheels(h, m, exact) { hh, mm ->
            touched = true
            draft = hhmm(hh, mm)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Switch(
                checked = exact,
                onCheckedChange = { on ->
                    touched = true
                    exact = on
                    // Back to 5-minute steps: to the nearest one.
                    if (!on) {
                        val t = (Math.round((h * 60 + m) / 5.0).toInt() * 5) % (24 * 60)
                        draft = hhmm(t / 60, t % 60)
                    }
                },
                modifier = Modifier.testTag("time-exact").semantics { contentDescription = exactly },
            )
            Txt(exactly, Type.row, c.mutedForeground, Modifier.weight(1f).clearAndSetSemantics {})
            PrimaryButton(stringResource(R.string.time_set, timeLabel(draft)), "time-set", modifier = Modifier) {
                val time = draft
                scope.launch { LastTimes.remember(context, kind, time) }
                onPick(time)
            }
        }
    }
}

/** The common times side by side, equally wide; three to a row when the longest ("12:00 PM", large text) doesn't fit so. */
@Composable
private fun Suggested(draft: String, onPick: (String) -> Unit) {
    val c = LocalColors.current
    val gap = 8.dp
    val measurer = rememberTextMeasurer()
    val labels = SUGGESTED.map { timeLabel(it) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val widest = with(LocalDensity.current) { labels.maxOf { measurer.measure(it, Type.row, maxLines = 1).size.width }.toDp() }
        val cell = (maxWidth - gap * (SUGGESTED.size - 1)) / SUGGESTED.size
        val columns = if (widest + 4.dp <= cell) SUGGESTED.size else 3
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            SUGGESTED.zip(labels).chunked(columns).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    row.forEach { (t, label) ->
                        val on = t == draft
                        val shape = RoundedCornerShape(EnsydoTokens.radius.control)
                        Box(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 40.dp)
                                .clip(shape)
                                .background(if (on) c.state else c.fillQuiet, shape)
                                .clickable(role = Role.Button) { onPick(t) }
                                .testTag("time-suggest-$t")
                                .semantics { selected = on },
                            contentAlignment = Alignment.Center,
                        ) { Txt(label, Type.row, if (on) c.stateForeground else c.foreground) }
                    }
                    // The last row's times keep the columns' width.
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

// TimeWheel's phone sizes: 44 px rows, 64 px wheels 4 px apart.
private val ROW = 44.dp
private val WHEEL = 64.dp

/** The wheels fade out above and below, as TimeWheel's mask (only its alpha counts: no colour is drawn). */
private val FADE = Brush.verticalGradient(0f to Color.Transparent, 0.35f to Color.Black, 0.65f to Color.Black, 1f to Color.Transparent)

/** The hour, minute (and AM/PM on a 12-hour phone) wheels; the row in the middle is the one picked. */
@Composable
private fun Wheels(h: Int, m: Int, exact: Boolean, onChange: (Int, Int) -> Unit) {
    val c = LocalColors.current
    val h24 = is24Hour()
    val locale = LocalConfiguration.current.locales[0]
    val step = if (exact) 1 else 5
    val minutes = remember(step) { (0 until 60 step step).map { "%02d".format(it) } }
    Box(Modifier.fillMaxWidth().height(ROW * 5), contentAlignment = Alignment.Center) {
        // The picked row's band, behind the wheels.
        Box(Modifier.fillMaxWidth().height(ROW).background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally)) {
            if (h24) {
                Wheel((0 until 24).map { "%02d".format(it) }, h, "time-hour", stringResource(R.string.time_hour)) { onChange(it, m) }
            } else {
                Wheel((0 until 12).map { if (it == 0) "12" else it.toString() }, h % 12, "time-hour", stringResource(R.string.time_hour)) {
                    onChange(it + (h / 12) * 12, m)
                }
            }
            Box(Modifier.height(ROW * 5), contentAlignment = Alignment.Center) { Txt(":", Type.wheelPicked, c.foreground) }
            Wheel(minutes, m / step, "time-minute", stringResource(R.string.time_minute)) { onChange(h, it * step) }
            if (!h24) {
                val marks = remember(locale) {
                    val f = DateTimeFormatter.ofPattern("a", locale)
                    listOf(LocalTime.of(9, 0).format(f), LocalTime.of(21, 0).format(f))
                }
                Wheel(marks, h / 12, "time-ampm", stringResource(R.string.time_ampm)) { onChange(h % 12 + it * 12, m) }
            }
        }
    }
}

/** One wheel: [values] in a snapping column, [index] in the middle; [onIndex] when it settles on another. */
@Composable
private fun Wheel(values: List<String>, index: Int, tag: String, label: String, onIndex: (Int) -> Unit) {
    val c = LocalColors.current
    val state = rememberLazyListState(index)
    val fling = rememberSnapFlingBehavior(state, SnapPosition.Center)
    val report by rememberUpdatedState(onIndex)
    val shown by rememberUpdatedState(index)
    val motion = LocalMotion.current
    // Picked elsewhere (a common time, Exact): the wheel turns to it.
    LaunchedEffect(index, values.size) { if (centered(state) != index) state.scrollTo(index, motion) }
    LaunchedEffect(state) {
        snapshotFlow { state.isScrollInProgress }.distinctUntilChanged().filter { !it }.collect {
            val i = centered(state)
            if (i != shown) report(i)
        }
    }
    LazyColumn(
        state = state,
        flingBehavior = fling,
        modifier = Modifier
            .height(ROW * 5)
            .width(WHEEL)
            .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
            .drawWithContent {
                drawContent()
                drawRect(FADE, blendMode = BlendMode.DstIn)
            }
            .testTag(tag)
            .wheelSemantics(label, values, index) { report(it) },
        contentPadding = PaddingValues(vertical = ROW * 2),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        itemsIndexed(values) { i, v ->
            Box(
                Modifier.height(ROW).fillMaxWidth().clickable { report(i) }.testTag("$tag-$v"),
                contentAlignment = Alignment.Center,
            ) {
                val on = i == index
                Txt(v, if (on) Type.wheelPicked else Type.wheel, if (on) c.foreground else c.mutedForeground, align = TextAlign.Center)
            }
        }
    }
}

/** The row whose middle is nearest the wheel's. */
private fun centered(state: LazyListState): Int {
    val info = state.layoutInfo
    val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
    return info.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - middle) }?.index ?: state.firstVisibleItemIndex
}
