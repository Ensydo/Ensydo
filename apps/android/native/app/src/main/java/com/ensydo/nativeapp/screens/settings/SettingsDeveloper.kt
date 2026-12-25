package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.Bar
import com.ensydo.nativeapp.ui.BarShape
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitch
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lowestBar
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.List
import com.ensydo.nativeapp.ui.sunkSurface
import kotlin.math.roundToInt

/**
 * Settings › Developer (DeveloperPage.svelte), listed after five taps on About's version: this
 * device's switches for looks and features in the making ([DevSwitches]). English only, as the web's.
 */
/** Settings › Developer in [settingsPages]. */
internal val developerPage: SettingsPage = { a -> developer(a.dev, a.onDev) }

internal fun LazyListScope.developer(dev: DevState, onChange: ((DevState) -> DevState) -> Unit, switches: List<DevSwitch> = DevSwitches.all) {
    if (switches.isEmpty()) {
        item(key = "dev-none", contentType = "note") {
            Txt("Nothing to switch on in this version.", Type.meta, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 16.dp).testTag("dev-none"))
        }
        return
    }
    item(key = "dev-switches", contentType = "group") {
        Group(null, modifier = Modifier.padding(bottom = 24.dp).testTag("dev-switches")) {
            switches.filter(dev::lists).forEach { s ->
                when {
                    s == DevSwitches.BarHeight -> BarHeightRow(s, dev) { v -> onChange { it.withValue(s, v) } }
                    s.range != null -> NumberRow(s, dev, s.range, s.usual, sample = s.within?.let { { HeaderSample(dev, dark = s == DevSwitches.HeaderDarkNight) } }) { v -> onChange { it.withValue(s, v) } }
                    s.options.isEmpty() -> SwitchRow(s.label, dev.isOn(s), "dev-${s.name}", s.desc) { on -> onChange { it.with(s, on) } }
                    else -> LookRow(s, dev.pick(s)) { o -> onChange { it.with(s, o) } }
                }
            }
        }
    }
}

/** A switch between looks: its name and what each is, then Off and its options. */
@Composable
private fun LookRow(s: DevSwitch, picked: String?, onPick: (String?) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(s.label, Type.row, c.foreground)
            Txt(s.desc, Type.meta, c.mutedForeground, maxLines = 8)
        }
        Choice(listOf(OFF) + s.options, picked ?: OFF, "dev-${s.name}", label = { it }) { onPick(it.takeIf { o -> o != OFF }) }
    }
}

/** The bottom bar's height: the slider moves the bar below it at once; Reset is the usual height. */
@Composable
private fun BarHeightRow(s: DevSwitch, dev: DevState, onSet: (Int?) -> Unit) {
    val five = dev.isOn(DevSwitches.BarTrial)
    val lowest = lowestBar(five, labels = !dev.isOn(DevSwitches.BarLabels)).value.toInt()
    NumberRow(s, dev, lowest..Bar.TALLEST.value.toInt(), BarShape.usual(five).value.toInt(), onSet = onSet)
}

/** A switch with a number: its name and what it is, the number and Reset to the [usual] one, a slider over [range], and a [sample] of it. */
@Composable
private fun NumberRow(s: DevSwitch, dev: DevState, range: IntRange, usual: Int, sample: (@Composable () -> Unit)? = null, onSet: (Int?) -> Unit) {
    val c = LocalColors.current
    val now = (dev.value(s) ?: usual).coerceIn(range)
    val said = "$now${s.unit}"
    val set by rememberUpdatedState { v: Int -> if (v != now) onSet(v.takeIf { it != usual }) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
        Txt(s.label, Type.row, c.foreground)
        Txt(s.desc, Type.meta, c.mutedForeground, Modifier.padding(top = 2.dp), maxLines = 8)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Txt(if (now == usual) "$said (usual)" else said, Type.row, c.foreground, Modifier.weight(1f).testTag("dev-${s.name}-value"), maxLines = 2)
            TextButton(onClick = { onSet(null) }, enabled = dev.value(s) != null, modifier = Modifier.testTag("dev-${s.name}-reset")) { Txt("Reset to $usual${s.unit}", Type.row, LocalContentColor.current) }
        }
        Slider(
            value = now.toFloat(),
            onValueChange = { set(it.roundToInt()) },
            valueRange = range.first.toFloat()..range.last.toFloat(),
            modifier = Modifier.fillMaxWidth().testTag("dev-${s.name}").semantics {
                contentDescription = s.label
                stateDescription = said
            },
        )
        sample?.invoke()
    }
}

/** The list header as it's set now, for a blue list, in the light or the [dark] theme. */
@Composable
private fun HeaderSample(dev: DevState, dark: Boolean) {
    val c = remember(dark) { EnsydoColors(dark) }
    val darker = if (dark) DevSwitches.HeaderDarkNight else DevSwitches.HeaderDarkDay
    val of = { s: DevSwitch -> dev.value(s) ?: s.usual }
    Row(
        Modifier
            .padding(top = 4.dp, bottom = 6.dp)
            .fillMaxWidth()
            .background(sunkSurface(c.info, c, of(darker), of(DevSwitches.HeaderTint)), RoundedCornerShape(EnsydoTokens.radius.card))
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Ico(LucidePaths.List, c.info, 20.dp)
        Spacer(Modifier.width(8.dp))
        Txt("Groceries", Type.rowSemibold, c.foreground)
    }
}

private const val OFF = "Off"

/** Five taps within two seconds show or hide Developer (VersionLabel.svelte). */
internal class VersionTaps(private val run: () -> Unit) {
    private var taps = emptyList<Long>()

    fun tap(now: Long) {
        taps = taps.filter { now - it < WINDOW_MS } + now
        if (taps.size < TAPS) return
        taps = emptyList()
        run()
    }

    private companion object {
        const val TAPS = 5
        const val WINDOW_MS = 2000L
    }
}
