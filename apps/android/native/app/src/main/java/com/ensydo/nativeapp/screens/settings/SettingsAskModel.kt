package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ask.Ask
import com.ensydo.nativeapp.ask.AskEntry
import com.ensydo.nativeapp.ask.AskProblem
import com.ensydo.nativeapp.ask.AskProvider
import com.ensydo.nativeapp.ask.AskStatus
import com.ensydo.nativeapp.ask.failureWords
import com.ensydo.nativeapp.ask.named
import com.ensydo.nativeapp.ui.ActionItem
import com.ensydo.nativeapp.ui.GROUP_BUTTON
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.HeldSheet
import com.ensydo.nativeapp.ui.LinkRow
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.SheetHead
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.momentText

/**
 * Model for Ask (the web's AiModelSettings.svelte): where it runs, its key or token, its address
 * where that can be changed, the model (from the place's own list once it's loaded). The core keeps
 * the key sealed on this device and gives it back to no one: here it only says that there is one.
 */
// @feature:ask.model-settings
@Composable
internal fun AskModelGroup() {
    val c = LocalColors.current
    val links = LocalUriHandler.current
    val form = Ask.form
    val p = form.provider
    val busy = Ask.status is AskStatus.Busy
    Group(stringResource(R.string.ai_model), modifier = Modifier.padding(bottom = 24.dp).testTag("ai-model"), note = stringResource(R.string.ai_model_desc)) {
        SelectRow(
            stringResource(R.string.ai_provider),
            listOf(null) + AskProvider.entries,
            p,
            "ai-provider",
            label = { it?.named() ?: stringResource(R.string.ai_provider_none) },
            key = { it?.id ?: "none" },
            onPick = Ask::pick,
        )
        if (p != null) {
            SheetField(
                stringResource(if (p.needsKey) R.string.ai_key else R.string.ai_token),
                form.key,
                { form.key = it },
                "ai-key",
                keyboard = KeyboardType.Password,
                secret = true,
                placeholder = "••••••••".takeIf { Ask.keyKept },
                autoCorrect = false,
            )
            Hint(if (p.needsKey) stringResource(R.string.ai_key_desc, p.named()) else stringResource(R.string.ai_token_desc))
            p.keysUrl?.let { url -> ActionItem(stringResource(R.string.ai_key_get), "ai-key-get") { runCatching { links.openUri(url) } } }
            if (p.editable) {
                SheetField(stringResource(R.string.ai_address), form.base, Ask::address, "ai-address", keyboard = KeyboardType.Uri, autoCorrect = false)
                Hint(stringResource(R.string.ai_address_desc) + " " + stringResource(R.string.ai_address_lan))
            }
            if (Ask.models.isNotEmpty()) {
                SelectRow(stringResource(R.string.ai_model_name), Ask.models, form.model, "ai-model-pick", label = { it }, onPick = { form.model = it })
            } else {
                SheetField(stringResource(R.string.ai_model_name), form.model, { form.model = it }, "ai-model-name", ime = ImeAction.Done, autoCorrect = false)
            }
            ActionItem(stringResource(R.string.ai_models_load), "ai-load", enabled = !busy && form.base.isNotBlank(), onClick = Ask::loadModels)
            PrimaryButton(
                stringResource(R.string.ai_save),
                "ai-save",
                enabled = !busy && form.model.isNotBlank() && form.base.isNotBlank(),
                modifier = GROUP_BUTTON,
                onClick = Ask::save,
            )
        }
        statusWords(Ask.status)?.let {
            Txt(it, Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 8.dp).announced().testTag("ai-status"), maxLines = Int.MAX_VALUE)
        }
        if (Ask.setup?.choice != null) ActionItem(stringResource(R.string.ai_remove), "ai-remove", destructive = true, onClick = Ask::remove)
    }
}

@Composable
private fun Hint(text: String) =
    Txt(text, Type.meta, LocalColors.current.mutedForeground, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp), maxLines = Int.MAX_VALUE)

@Composable
private fun statusWords(status: AskStatus?): String? = when (status) {
    null, AskStatus.Busy -> null
    is AskStatus.Saved -> stringResource(R.string.ai_saved, status.name)
    AskStatus.NoModels -> stringResource(R.string.ai_models_none)
    is AskStatus.Wrong -> stringResource(
        when (status.problem) {
            AskProblem.Address -> R.string.ai_need_address
            AskProblem.Model -> R.string.ai_need_model
            AskProblem.Key -> R.string.ai_need_key
        },
    )
    // (Loading the list asked for no model: a 404 is about the address.)
    is AskStatus.Failed -> failureWords(status.failure?.let { if (it.kind == "model") it.copy(kind = "server") else it }, Ask.form.provider, Ask.form.base, Ask.form.model)
}

/** What was sent (the web's AiSentSettings.svelte): every request of the last 30 days, its text on a tap, and Clear. */
// @feature:ask.sent-log
@Composable
internal fun AskSentGroup() {
    val ready = Ask.setup != null
    LaunchedEffect(ready) { if (ready) Ask.loadSent() }
    val entries = Ask.sent.orEmpty()
    var shown by remember { mutableIntStateOf(SENT_STEP) }
    Group(stringResource(R.string.ai_sent), modifier = Modifier.padding(bottom = 24.dp).testTag("ai-sent"), note = stringResource(R.string.ai_sent_desc)) {
        if (Ask.sentFailed) {
            Txt(stringResource(R.string.ai_sent_unread), Type.row, LocalColors.current.foreground, Modifier.padding(horizontal = 16.dp, vertical = 14.dp).testTag("ai-sent-unread"), maxLines = Int.MAX_VALUE)
            ActionItem(stringResource(R.string.ai_sent_clear), "ai-sent-clear", destructive = true, onClick = Ask::clearSent)
        } else if (entries.isEmpty()) {
            // (Blank until the core has said.)
            if (Ask.sent != null) Txt(stringResource(R.string.ai_sent_none), Type.row, LocalColors.current.foreground, Modifier.padding(horizontal = 16.dp, vertical = 14.dp).testTag("ai-sent-none"), maxLines = Int.MAX_VALUE)
        } else {
            entries.take(shown).forEach { e -> LinkRow(e.place(), momentText(e.at), "ai-sent-entry", out = false) { Ask.open(e) } }
            if (entries.size > shown) ActionItem(stringResource(R.string.ai_sent_more), "ai-sent-more") { shown += SENT_STEP }
            ActionItem(stringResource(R.string.ai_sent_clear), "ai-sent-clear", destructive = true, onClick = Ask::clearSent)
        }
    }
    HeldSheet(Ask.opened, onDismiss = Ask::closeSent) { (entry, text) ->
        SheetHead(stringResource(R.string.ai_sent))
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
            Txt(entry.place() + " · " + momentText(entry.at), Type.meta, LocalColors.current.mutedForeground, Modifier.padding(bottom = 12.dp), maxLines = Int.MAX_VALUE)
            // (Null: on its way. Empty: 30 days are over, it was cleared, or it can't be read.)
            if (text != null) SelectionContainer {
                Txt(text.ifEmpty { stringResource(R.string.ai_sent_gone) }, Type.body, LocalColors.current.foreground, Modifier.testTag("ai-sent-request"), maxLines = Int.MAX_VALUE)
            }
        }
    }
}

/** Where a request went: whose model, which, and the computer when it isn't the provider's own. */
@Composable
private fun AskEntry.place(): String =
    listOfNotNull(provider?.named() ?: host, model, host.takeIf { provider?.editable == true }).joinToString(" · ")

/** So many of "What was sent" show at a time. */
private const val SENT_STEP = 20
