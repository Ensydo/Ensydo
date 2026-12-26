package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.plan.PlanPage
import com.ensydo.nativeapp.plan.TrialDays
import com.ensydo.nativeapp.plan.daysLeft
import com.ensydo.nativeapp.plan.planDay
import com.ensydo.nativeapp.plan.said
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.TitleAndValue
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights

/**
 * Settings › Plan, read only (`PlanSettings.svelte` where nothing is sold): the plan the server
 * says, the free trial's days, or its offer. [starting]: the trial's start is on its way;
 * [failed]: the last one failed. [onStart] starts it.
 */
@Immutable
data class PlanSettingsView(
    val page: PlanPage,
    val starting: Boolean = false,
    val failed: Boolean = false,
    val onStart: () -> Unit = {},
)

/** Settings › Plan's page ([SettingsPageArgs.plan]). */
internal val planPage: SettingsPage = { a ->
    item(key = "plan", contentType = "group") { a.plan?.invoke() }
}

// @feature:billing.plan
@Composable
fun PlanSettings(view: PlanSettingsView, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val page = view.page
    Column(modifier.testTag("plan-settings"), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        Group(null, modifier = Modifier.testTag("plan-status")) {
            Row(Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                TitleAndValue(Modifier.weight(1f), gap = 12.dp, title = {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Txt(stringResource(R.string.plan_name), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                        page.desc?.let { Txt(said(it), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE) }
                    }
                }) {
                    Txt(page.status.map { said(it) }.joinToString(" · "), Type.row, c.mutedForeground, Modifier.testTag("plan-state"), maxLines = Int.MAX_VALUE)
                }
            }
        }
        page.trial?.let { trial ->
            // @feature:billing.trial
            Group(null, modifier = Modifier.testTag("plan-trial")) {
                TrialDaysRow(trial)
                Line(stringResource(R.string.plan_card), stringResource(R.string.plan_card_none))
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(stringResource(R.string.plan_e2e), Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                    Txt(stringResource(R.string.plan_e2e_desc), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
                }
            }
            page.after?.let { after ->
                Group(stringResource(R.string.plan_trial_after_title)) {
                    Txt(said(after), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 12.dp).testTag("plan-trial-after"), maxLines = Int.MAX_VALUE)
                }
            }
        }
        page.offer?.let { (go, note) ->
            // @feature:billing.trial
            Group(null, modifier = Modifier.testTag("plan-trial-offer")) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    PrimaryButton(said(go), "plan-trial-go", enabled = !view.starting, modifier = Modifier.fillMaxWidth(), onClick = view.onStart)
                    Txt(said(note), Type.meta, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
                    if (view.failed) Txt(stringResource(R.string.trial_offer_failed), Type.row, c.destructive, Modifier.fillMaxWidth().testTag("plan-trial-failed"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
                }
            }
        }
    }
}

/** The trial's days (`TrialDays.svelte`): how many are left, how far through, its first and last day. */
@Composable
private fun TrialDaysRow(trial: TrialDays) {
    val c = LocalColors.current
    val name = stringResource(R.string.trial_free)
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).testTag("trial-days"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Txt(name, Type.rowMedium, c.foreground, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
            Txt(daysLeft(trial.left), Type.meta.copy(fontWeight = FontWeights.fontSemibold), c.primaryText, Modifier.testTag("trial-days-left"))
        }
        LinearProgressIndicator(
            progress = { (trial.progress / 1000f).coerceIn(0.02f, 1f) },
            modifier = Modifier.fillMaxWidth().height(6.dp).semantics { contentDescription = name },
            color = c.primary,
            trackColor = c.fillQuiet,
            gapSize = 0.dp,
            drawStopIndicator = {},
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Txt(stringResource(R.string.trial_since, planDay(trial.since)), Type.meta, c.mutedForeground, Modifier.weight(1f))
            Txt(stringResource(R.string.trial_until, planDay(trial.until)), Type.meta, c.mutedForeground)
        }
    }
}

/** A row's name and its value at the end. */
@Composable
private fun Line(name: String, value: String) {
    val c = LocalColors.current
    Row(Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        TitleAndValue(Modifier.weight(1f), gap = 12.dp, title = { Txt(name, Type.row, c.foreground, maxLines = Int.MAX_VALUE) }) {
            Txt(value, Type.row, c.mutedForeground)
        }
    }
}
