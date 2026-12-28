package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.meaning.MeaningHub
import com.ensydo.nativeapp.meaning.MeaningStatus
import com.ensydo.nativeapp.ui.ActionItem
import com.ensydo.nativeapp.ui.rowHeight
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.NotYet
import com.ensydo.nativeapp.ui.SwitchRow
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.devOn
import kotlin.math.roundToLong

/**
 * Settings › Assist & search (AiPage.svelte; RDDu4kBq): search by meaning on or off on this
 * device, where its model stands (the download's progress shows only here), Download now, and
 * Remove the downloaded model (while it's off). On a phone Android calls low on memory it stays off, and says why. Then Ask's model and
 * what was sent to it (SettingsAskModel.kt). Each behind its developer switch until it's done.
 */
internal val aiPage: SettingsPage = { _ ->
    item(key = "meaning", contentType = "group") {
        val runner by MeaningHub.runner.collectAsState()
        val r = runner
        if (!devOn(DevSwitches.Meaning) || r == null) {
            if (!devOn(DevSwitches.Ask)) NotYet()
        } else {
            val status by r.status.collectAsState()
            MeaningGroup(status, onSwitch = { r.switch(it) }, onDownload = { r.downloadNow() }, onRemove = { r.removeModel() })
        }
    }
    item(key = "ask-model", contentType = "group") { if (devOn(DevSwitches.Ask)) AskModelGroup() }
    item(key = "ask-sent", contentType = "group") { if (devOn(DevSwitches.Ask)) AskSentGroup() }
}

/** Search by meaning's group: the switch, then where it stands with its action. */
// @feature:search.by-meaning
@Composable
internal fun MeaningGroup(status: MeaningStatus, onSwitch: (Boolean) -> Unit, onDownload: () -> Unit, onRemove: () -> Unit) {
    Column(Modifier.padding(bottom = 24.dp).testTag("settings-meaning")) {
        Group(stringResource(R.string.ai_meaning)) {
            // A phone low on memory: it can't be turned on, and the row below says why (not the old app's: a native rule).
            val low = status is MeaningStatus.LowMemory
            SwitchRow(stringResource(R.string.ai_meaning), status !is MeaningStatus.Off && !low, "meaning-search", stringResource(R.string.ai_meaning_desc), enabled = !low) { onSwitch(it) }
            Box(Modifier.fillMaxWidth().heightIn(min = rowHeight(false)).padding(horizontal = 16.dp, vertical = 10.dp).testTag("meaning-status"), contentAlignment = Alignment.CenterStart) {
                Txt(statusWords(status), Type.row, LocalColors.current.foreground, maxLines = Int.MAX_VALUE)
            }
            when (status) {
                is MeaningStatus.Absent, is MeaningStatus.Failed -> ActionItem(stringResource(R.string.ai_download_now), "meaning-download", onClick = onDownload)
                // Only while it's off, as the web's: on, it would download the model again by itself.
                is MeaningStatus.Off -> if (status.present) ActionItem(stringResource(R.string.ai_remove_model), "meaning-remove", destructive = true, onClick = onRemove)
                else -> Unit
            }
        }
    }
}

@Composable
private fun statusWords(status: MeaningStatus): String = when (status) {
    is MeaningStatus.Off -> stringResource(R.string.ai_meaning_off)
    MeaningStatus.LowMemory -> stringResource(R.string.ai_meaning_low_memory)
    MeaningStatus.Unavailable -> stringResource(R.string.ai_meaning_unavailable)
    is MeaningStatus.Absent -> megabytes(status.bytes).let {
        stringResource(if (status.auto) R.string.ai_meaning_waiting_app else R.string.ai_meaning_absent, it)
    }
    is MeaningStatus.Downloading -> stringResource(R.string.ai_meaning_downloading, status.percent)
    is MeaningStatus.Indexing -> stringResource(R.string.ai_meaning_indexing, status.done, status.total)
    MeaningStatus.Ready -> stringResource(R.string.ai_meaning_ready)
    is MeaningStatus.Failed -> stringResource(R.string.ai_meaning_failed, status.error)
}

/** The web's `${Math.round(bytes / 1e6)} MB`. */
private fun megabytes(bytes: Long) = "${(bytes / 1e6).roundToLong()} MB"
