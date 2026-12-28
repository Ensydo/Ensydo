package com.ensydo.nativeapp.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.routines.dayLabel
import com.ensydo.nativeapp.screens.settings.FeedbackText
import com.ensydo.nativeapp.ui.Checkbox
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
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.Radii
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * Ask (the web's AskSheet.svelte; behind the developer switch): a question about the tasks, the
 * answer in plain text, the tasks it's about ([onOpen]) and tasks to make, each shown whole and
 * made only once ticked. Without a model it shows the way to one ([onSetup]). Closed, what's under
 * way stops; the conversation stays until the app ends or the account goes.
 */
// @feature:ask.ask
@Composable
internal fun AskSheet(visible: Boolean, onDismiss: () -> Unit, onSetup: () -> Unit, onOpen: (String) -> Unit) {
    LaunchedEffect(visible) { if (!visible) Ask.talk.stop() }
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        SheetHead(stringResource(R.string.ask_title))
        AskBody(onSetup, onOpen)
    }
}

@Composable
internal fun ColumnScope.AskBody(onSetup: () -> Unit, onOpen: (String) -> Unit) {
    val c = LocalColors.current
    val talk = Ask.talk
    val setup = Ask.setup
    val choice = setup?.choice
    val noModel = setup != null && choice == null
    if (choice != null) {
        Txt(stringResource(R.string.ask_with, choice.provider.named(), choice.model), Type.meta, c.mutedForeground, Modifier.padding(start = 20.dp, end = 20.dp, bottom = 8.dp).testTag("ask-model"), maxLines = 2)
    }
    val scroll = rememberScrollState()
    // A question sent is in view; its answer then grows below it, read from its start.
    LaunchedEffect(talk.exchanges.size) {
        withFrameNanos {}
        scroll.scrollTo(scroll.maxValue)
    }
    Column(
        Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll).padding(start = 20.dp, end = 20.dp, bottom = 16.dp).testTag("ask"),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (talk.exchanges.isEmpty() && !noModel) Txt(stringResource(R.string.ask_intro), Type.body, c.mutedForeground, Modifier.testTag("ask-intro"), maxLines = Int.MAX_VALUE)
        talk.exchanges.forEach { Exchange(talk, it, onOpen) }
    }
    if (noModel) SetupWay(onSetup) else AskField(talk)
}

@Composable
private fun AskField(talk: AskTalk) {
    val c = LocalColors.current
    val hint = stringResource(R.string.ask_placeholder)
    val send = stringResource(R.string.ask_send)
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    // Opened to ask: the keyboard comes. With a conversation in it, it's there to be read first.
    LaunchedEffect(Unit) { if (talk.exchanges.isEmpty()) focus.requestFocus() }
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        FeedbackText(talk.draft, { talk.draft = it }, hint, "ask-input", ControlsTouch.control, Modifier.weight(1f).focusRequester(focus), max = 160.dp)
        val ready = talk.draft.isNotBlank() && !talk.waiting
        Box(
            Modifier.size(ControlsTouch.control)
                .background(if (ready) c.primary else c.fillQuiet, CircleShape)
                .tap(enabled = ready) {
                    talk.send()
                    // It would cover half of what comes back, and the button that adds the suggested tasks.
                    keyboard?.hide()
                }
                .semantics { contentDescription = send }
                .testTag("ask-send"),
            contentAlignment = Alignment.Center,
        ) { Ico(LucidePaths.ArrowUp, if (ready) c.onPrimary else c.mutedForeground, 18.dp) }
    }
}

@Composable
private fun Exchange(talk: AskTalk, ex: AskExchange, onOpen: (String) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().testTag("ask-exchange"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Txt(
            ex.question,
            Type.body,
            c.foreground,
            Modifier.align(Alignment.End).padding(start = 48.dp).background(c.fillQuiet, RoundedCornerShape(Radii.radiusSurface)).padding(horizontal = 12.dp, vertical = 8.dp).testTag("ask-question"),
            maxLines = Int.MAX_VALUE,
        )
        when (val reply = ex.reply) {
            AskReply.Busy -> {
                Txt(stringResource(R.string.ask_thinking), Type.body, c.mutedForeground, Modifier.announced().testTag("ask-busy"), maxLines = Int.MAX_VALUE)
                SecondaryButton(stringResource(R.string.steps_stop), "ask-stop", modifier = Modifier) { talk.stop() }
            }
            is AskReply.Asks -> ConsentCard(reply.consent, onSend = { talk.agree(ex) }, onCancel = { talk.stop() })
            is AskReply.Failed -> {
                val choice = Ask.setup?.choice
                Txt(failureWords(reply.failure, choice?.provider, choice?.base.orEmpty(), choice?.model.orEmpty()), Type.body, c.destructive, Modifier.announced().testTag("ask-error"), maxLines = Int.MAX_VALUE)
                SecondaryButton(stringResource(R.string.ask_retry), "ask-retry", enabled = !talk.waiting, modifier = Modifier) { talk.retry(ex) }
            }
            is AskReply.Answer -> {
                // Plain text on purpose, no Markdown, picture or link: what others wrote in a shared list can lead the model.
                if (reply.answer.text.isNotBlank()) Txt(reply.answer.text, Type.body, c.foreground, Modifier.announced().testTag("ask-answer"), maxLines = Int.MAX_VALUE)
                if (reply.answer.tasks.isNotEmpty()) About(reply.answer.tasks, onOpen)
                if (reply.answer.make.isNotEmpty()) Suggested(talk, ex, reply.answer.make)
            }
        }
    }
}

/** The tasks an answer is about: a tap opens one. */
@Composable
private fun About(tasks: List<AskAbout>, onOpen: (String) -> Unit) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    Column(Modifier.fillMaxWidth()) {
        tasks.forEach { t ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).tap { onOpen(t.id) }.padding(vertical = 6.dp).testTag("ask-task"),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(t.title.ifBlank { untitled }, Type.row, c.foreground, Modifier.weight(1f), maxLines = 2)
                Txt(t.list.ifBlank { untitled }, Type.meta, c.mutedForeground, Modifier.widthIn(max = 120.dp))
            }
        }
    }
}

/**
 * Tasks the model suggests, none ticked: where each goes, whether others see it there, and its
 * whole note stand there before it's picked, as a shared list's text can lead the model.
 */
// @feature:ask.make-tasks
@Composable
private fun Suggested(talk: AskTalk, ex: AskExchange, tasks: List<AskMade>) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        tasks.forEachIndexed { i, t ->
            val done = i in ex.made
            val open = !done && !ex.making
            Row(
                Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control)
                    .toggleable(done || i in ex.picked, enabled = open, role = Role.Checkbox) { talk.pick(ex, i) }
                    .padding(vertical = 8.dp).testTag("ask-make"),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Checkbox(done || i in ex.picked, null, enabled = open)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Txt(t.title, Type.row, c.foreground, maxLines = Int.MAX_VALUE)
                    Txt(t.place(), Type.meta, c.mutedForeground, Modifier.testTag("ask-make-place"), maxLines = Int.MAX_VALUE)
                    t.note?.ifBlank { null }?.let { Txt(it, Type.meta, c.mutedForeground, Modifier.testTag("ask-make-note"), maxLines = Int.MAX_VALUE) }
                }
            }
        }
        if (ex.made.isNotEmpty()) Txt(pluralStringResource(R.plurals.ask_made, ex.made.size, ex.made.size), Type.meta, c.mutedForeground, Modifier.announced().testTag("ask-made"), maxLines = Int.MAX_VALUE)
        if (ex.makeFailed) Txt(stringResource(R.string.routine_not_saved_yet), Type.meta, c.destructive, Modifier.announced().testTag("ask-make-failed"), maxLines = Int.MAX_VALUE)
        if (ex.nowShared) Txt(stringResource(R.string.ask_now_shared), Type.meta, c.foreground, Modifier.announced().testTag("ask-now-shared"), maxLines = Int.MAX_VALUE)
        val picked = ex.picked.size
        // (Made some and none ticked: nothing left to say.)
        if (picked > 0 || ex.made.isEmpty()) {
            PrimaryButton(
                if (picked > 0) pluralStringResource(R.plurals.ask_make, picked, picked) else stringResource(R.string.ask_make_none),
                "ask-make-add",
                enabled = picked > 0 && !ex.making,
                modifier = Modifier.padding(top = 4.dp),
            ) { talk.make(ex) }
        }
    }
}

/** Where a suggested task goes, whether others see it there, and its day. */
@Composable
private fun AskMade.place(): String {
    val name = if (list == null) stringResource(R.string.list_inbox) else list.name.ifBlank { stringResource(R.string.untitled) }
    val shared = if (list?.shared == true) stringResource(R.string.ask_list_shared) else null
    val today = remember { LocalDate.now() }
    val day = date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val start = day?.let { dayLabel(it.toString(), ChronoUnit.DAYS.between(today, it), it.year == today.year) }
    return listOfNotNull(name, shared, start).joinToString(" · ")
}
