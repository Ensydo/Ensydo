package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitch
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type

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
            switches.forEachIndexed { i, s ->
                if (i > 0) Rule()
                if (s.options.isEmpty()) {
                    SwitchRow(s.label, dev.isOn(s), "dev-${s.name}", s.desc) { on -> onChange { it.with(s, on) } }
                } else {
                    LookRow(s, dev.pick(s)) { o -> onChange { it.with(s, o) } }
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
