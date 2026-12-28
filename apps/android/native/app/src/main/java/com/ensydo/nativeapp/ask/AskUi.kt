package com.ensydo.nativeapp.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.ButtonRow
import com.ensydo.nativeapp.ui.CardMenuEntry
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SecondaryButton
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Sparkles
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/** The provider's name as the person reads it. */
@Composable
internal fun AskProvider.named(): String = if (this == AskProvider.Other) stringResource(R.string.ai_provider_other) else label

/** Why a request to [provider] failed, in words; null: this device's store did. */
@Composable
internal fun failureWords(failure: AskFailure?, provider: AskProvider?, base: String, model: String): String {
    val name = provider?.named().orEmpty()
    return when (failure?.kind) {
        null -> stringResource(R.string.routine_not_saved_yet)
        "unreachable" -> stringResource(R.string.ask_error_unreachable, hostOf(base))
        "key" -> stringResource(R.string.ask_error_key, name)
        "model" -> stringResource(R.string.ask_error_model, name, model)
        "rate" -> stringResource(R.string.ask_error_rate, name)
        "answer" -> stringResource(R.string.ask_error_answer, failure.message.orEmpty()).withoutColon()
        else -> stringResource(R.string.ask_error_server, name, failure.message.orEmpty()).withoutColon()
    }
}

/** The server gave no words of its own: the sentence ends before them. */
private fun String.withoutColon() = trimEnd().removeSuffix(":")

/** Steps are suggested where subtasks can be added, and not for a task that is done (as on the web). */
internal fun offersSteps(subtasks: Boolean, done: Boolean) = subtasks && !done

/** ⋯ → Suggest steps, for a task (no note): the card stays open on what comes. */
@Composable
internal fun stepsMenuEntry(task: String): CardMenuEntry =
    CardMenuEntry("steps", stringResource(R.string.steps_suggest), LucidePaths.Sparkles) { Ask.suggest(task) }

/**
 * Suggest steps' drafts under a task's subtasks (the web's StepDrafts.svelte): faded, each kept (+)
 * or left out (×), or all at once ([onAdd] makes the subtask); the question before the first request
 * to a place shows here too.
 */
// @feature:tasks.suggest-steps
@Composable
internal fun StepDrafts(task: String, draft: StepDraft?, onAdd: (String) -> Unit, modifier: Modifier = Modifier) {
    if (draft == null) return
    val c = LocalColors.current
    Column(modifier.fillMaxWidth().testTag("step-drafts"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when (draft) {
            is StepDraft.Asks -> ConsentCard(draft.consent, onSend = { Ask.agree(task) }, onCancel = { Ask.drop(task) })
            StepDraft.Busy -> {
                Txt(stringResource(R.string.steps_thinking), Type.body, c.mutedForeground, Modifier.padding(horizontal = 4.dp).announced().testTag("steps-busy"), maxLines = Int.MAX_VALUE)
                SecondaryButton(stringResource(R.string.steps_stop), "steps-stop", modifier = Modifier) { Ask.drop(task) }
            }
            is StepDraft.Failed -> {
                val choice = Ask.setup?.choice
                val words = if (draft.failure?.kind == "answer") stringResource(R.string.steps_none) else failureWords(draft.failure, choice?.provider, choice?.base.orEmpty(), choice?.model.orEmpty())
                Txt(words, Type.body, c.mutedForeground, Modifier.padding(horizontal = 4.dp).announced().testTag("steps-error"), maxLines = Int.MAX_VALUE)
                ButtonRow {
                    SecondaryButton(stringResource(R.string.steps_discard), "steps-discard", modifier = Modifier, lines = 2) { Ask.drop(task) }
                    SecondaryButton(stringResource(R.string.ask_retry), "steps-retry", modifier = Modifier, lines = 2) { Ask.suggest(task) }
                }
            }
            is StepDraft.Steps -> {
                Txt(
                    stringResource(R.string.steps_heading),
                    Type.xs.copy(fontWeight = FontWeights.fontMedium),
                    c.mutedForeground,
                    Modifier.padding(horizontal = 4.dp).semantics { heading() }.announced(),
                )
                Column {
                    draft.steps.forEachIndexed { i, step ->
                        Row(Modifier.fillMaxWidth().padding(start = 4.dp).testTag("step-draft"), verticalAlignment = Alignment.CenterVertically) {
                            // Faded: a draft, not a subtask yet.
                            Txt(step, Type.body, c.mutedForeground, Modifier.weight(1f).padding(vertical = 4.dp), maxLines = Int.MAX_VALUE)
                            StepButton(LucidePaths.Plus, stringResource(R.string.steps_keep), "step-keep") { Ask.keep(task, i).forEach(onAdd) }
                            StepButton(LucidePaths.X, stringResource(R.string.steps_drop), "step-drop") { Ask.drop(task, i) }
                        }
                    }
                }
                ButtonRow {
                    SecondaryButton(stringResource(R.string.steps_discard), "steps-discard", modifier = Modifier, lines = 2) { Ask.drop(task) }
                    PrimaryButton(pluralStringResource(R.plurals.steps_add_all, draft.steps.size, draft.steps.size), "steps-add-all", modifier = Modifier) {
                        Ask.keep(task).forEach(onAdd)
                    }
                }
            }
        }
    }
}

@Composable
private fun StepButton(icon: List<String>, label: String, tag: String, onClick: () -> Unit) {
    Box(
        Modifier.size(ControlsTouch.control).tap(onClick = onClick).testTag(tag).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Ico(icon, LocalColors.current.mutedForeground, 18.dp) }
}

/**
 * The question before the first request to a place (the web's AiConsent.svelte): where the tasks go,
 * the shared lists whose tasks go too, Send or Cancel.
 */
// @feature:ask.consent
@Composable
internal fun ConsentCard(consent: AskConsent, onSend: () -> Unit, onCancel: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalColors.current
    val name = consent.provider.named()
    Column(
        modifier.fillMaxWidth().background(c.fillQuiet, RoundedCornerShape(Radii.radiusSurface)).padding(16.dp).testTag("ask-consent"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Txt(
            stringResource(if (consent.home != null) R.string.ai_consent_home_title else R.string.ai_consent_cloud_title, name),
            Type.rowSemibold,
            c.foreground,
            Modifier.semantics { heading() }.announced(),
            maxLines = Int.MAX_VALUE,
        )
        Txt(
            when (consent.home) {
                "this" -> stringResource(R.string.ai_consent_home_this, name)
                "network" -> stringResource(R.string.ai_consent_home_network, name, consent.host)
                "elsewhere" -> stringResource(R.string.ai_consent_home_elsewhere, name, consent.host)
                else -> stringResource(R.string.ai_consent_cloud, name, consent.host)
            },
            Type.body,
            c.mutedForeground,
            maxLines = Int.MAX_VALUE,
        )
        if (consent.shared.isNotEmpty()) {
            Txt(stringResource(R.string.ai_consent_shared, consent.shared.joinToString { it.name }), Type.body, c.foreground, Modifier.testTag("ask-consent-shared"), maxLines = Int.MAX_VALUE)
        }
        Txt(stringResource(R.string.ai_consent_log), Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
        ButtonRow {
            SecondaryButton(stringResource(R.string.ai_consent_cancel), "ask-consent-cancel", modifier = Modifier, lines = 2, onTint = true, onClick = onCancel)
            PrimaryButton(stringResource(R.string.ai_consent_send), "ask-consent-send", modifier = Modifier, onClick = onSend)
        }
    }
}

/** The setup sheet's way to Settings › Assist: the card it was asked from goes with it, and back leads to Settings. */
internal fun openAskSettings(ui: Chrome, nav: Nav) {
    Ask.needsSetup = false
    ui.askOpen = false
    ui.dropCard()
    nav.go(Route.Settings)
    nav.go(Route.SettingsPage("ai"))
}

/** Asked for something with no model picked: what it needs, and the way to its settings. */
// @feature:ask.model-settings
@Composable
internal fun AskSetupSheet(visible: Boolean, onDismiss: () -> Unit, onOpen: () -> Unit) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        SheetHead(stringResource(R.string.ask_setup_title))
        SetupWay(onOpen)
    }
}

/** What Ask needs before anything can be asked, and the way to its settings. */
@Composable
internal fun SetupWay(onOpen: () -> Unit) {
    Txt(
        stringResource(R.string.ask_setup_text),
        Type.body,
        LocalColors.current.mutedForeground,
        Modifier.padding(start = 20.dp, end = 20.dp, bottom = 12.dp).testTag("ask-setup"),
        maxLines = Int.MAX_VALUE,
    )
    PrimaryButton(stringResource(R.string.ask_setup_open), "ask-setup-open", onClick = onOpen)
}
