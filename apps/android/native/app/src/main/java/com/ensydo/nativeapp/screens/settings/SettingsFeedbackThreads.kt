package com.ensydo.nativeapp.screens.settings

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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.feedback.FeedbackMessage
import com.ensydo.nativeapp.feedback.FeedbackThread
import com.ensydo.nativeapp.ui.rowTap
import com.ensydo.nativeapp.ui.EnsydoSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Paperclip
import com.ensydo.nativeapp.ui.tap
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.delay

/** How long Send waits for the answer to show in the thread before it can be tapped again. */
private const val ANSWER_MS = 3000L

/** What the threads do: ask for replies ([onLook], with the thread opened), answer in one, and see its newest reply. */
class FeedbackThreadActions(
    val onLook: (String?) -> Unit = {},
    val onAnswer: (String, String) -> Unit = { _, _ -> },
    val onSeen: (String) -> Unit = {},
)

/**
 * Settings › Feedback once something was sent (YourFeedback.svelte): a row per thread with its
 * state, a dot on one with a reply not seen yet; a tap opens the thread in a sheet.
 */
// @feature:feedback.thread
@Composable
fun YourFeedback(threads: List<FeedbackThread>, actions: FeedbackThreadActions) {
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // Replies are asked for as the page opens, and at once as a thread does.
    LaunchedEffect(open) { actions.onLook(open) }
    if (threads.isEmpty()) return
    Group(stringResource(R.string.feedback_yours), modifier = Modifier.padding(bottom = 24.dp).testTag("your-feedback")) {
        for (t in threads) ThreadRow(t) { open = t.id }
    }
    val shown = threads.firstOrNull { it.id == open }
    EnsydoSheet(visible = shown != null, onDismiss = { open = null }) {
        if (shown != null) FeedbackThreadSheet(shown, actions)
    }
}

@Composable
private fun ThreadRow(t: FeedbackThread, onOpen: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).rowTap(onClick = onOpen).testTag("feedback-thread-row").padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Txt(t.messages.firstOrNull()?.text.orEmpty(), if (t.unread) Type.rowSemibold else Type.row, c.foreground)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ThreadStatus(t)
                Txt(day(t.messages.lastOrNull()?.at ?: t.createdAt), Type.meta, c.mutedForeground)
            }
        }
        if (t.unread) ReplyDot()
        Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
    }
}

/** A reply not seen yet. */
@Composable
private fun ReplyDot() {
    val c = LocalColors.current
    val says = stringResource(R.string.feedback_new_reply)
    Box(Modifier.size(10.dp).background(c.primary, CircleShape).testTag("feedback-unread").semantics { contentDescription = says })
}

/** A thread's state as its sender sees it (FeedbackStatus.svelte). */
@Composable
private fun ThreadStatus(t: FeedbackThread) {
    val c = LocalColors.current
    val (words, ink) = when (t.status) {
        "waiting" -> stringResource(R.string.feedback_status_waiting) to c.mutedForeground
        "failed" -> stringResource(R.string.feedback_status_failed) to c.destructive
        "replied" -> stringResource(R.string.feedback_status_replied) to c.primaryText
        "fixed" -> stringResource(R.string.feedback_status_fixed, t.fixedIn.orEmpty()) to c.success
        else -> stringResource(R.string.feedback_status_sent) to c.mutedForeground
    }
    Box(Modifier.background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control)).padding(horizontal = 8.dp, vertical = 2.dp)) {
        Txt(words, Type.xs, ink, Modifier.testTag("feedback-status"))
    }
}

/**
 * One thread (FeedbackThread.svelte): its state, the messages (yours on the right, the team's on
 * the left) with the newest in sight, and a field to answer. While it's open its replies are seen.
 */
// @feature:feedback.thread
@Composable
internal fun ColumnScope.FeedbackThreadSheet(t: FeedbackThread, actions: FeedbackThreadActions) {
    val c = LocalColors.current
    var answer by rememberSaveable(t.id) { mutableStateOf("") }
    // The messages there when Send was tapped: the text goes once the answer is one of them, so
    // one that couldn't be kept stays to send again.
    var before by remember(t.id) { mutableStateOf<Set<String>?>(null) }
    LaunchedEffect(t.messages, before) {
        val had = before ?: return@LaunchedEffect
        if (t.messages.any { !it.team && it.id !in had }) answer = "" else delay(ANSWER_MS)
        before = null
    }
    val scroll = rememberScrollState()
    LaunchedEffect(t.id, t.messages.size) {
        if (t.unread) actions.onSeen(t.id)
    }
    LaunchedEffect(t.messages.size, scroll.maxValue) { scroll.scrollTo(scroll.maxValue) }
    SheetTitle(stringResource(R.string.feedback_yours))
    Column(
        Modifier.weight(1f, fill = false).verticalScroll(scroll).padding(horizontal = 16.dp, vertical = 8.dp).testTag("feedback-thread"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ThreadStatus(t)
            Txt(stringResource(R.string.feedback_started, moment(t.createdAt)), Type.meta, c.mutedForeground)
        }
        for (m in t.messages) Message(m)
    }
    FeedbackText(answer, { answer = it.take(TEXT_MAX) }, stringResource(R.string.feedback_answer), "feedback-answer", 48.dp, max = 140.dp)
    PrimaryButton(stringResource(R.string.feedback_send_go), "feedback-answer-send", enabled = before == null && answer.isNotBlank()) {
        before = t.messages.map { it.id }.toSet()
        actions.onAnswer(t.id, answer.trim())
    }
}

@Composable
private fun Message(m: FeedbackMessage) {
    val c = LocalColors.current
    val who = stringResource(if (m.team) R.string.feedback_team else R.string.feedback_you)
    val state = when {
        m.waiting -> stringResource(R.string.feedback_status_waiting)
        m.failed -> stringResource(R.string.feedback_status_failed)
        else -> moment(m.at)
    }
    Column(
        Modifier.fillMaxWidth().padding(start = if (m.team) 0.dp else 40.dp, end = if (m.team) 40.dp else 0.dp)
            .testTag(if (m.team) "feedback-team-message" else "feedback-my-message"),
        horizontalAlignment = if (m.team) Alignment.Start else Alignment.End,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Txt("$who · $state", Type.xs, if (m.failed) c.destructive else c.mutedForeground, Modifier.padding(horizontal = 4.dp))
        Box(
            Modifier.background(if (m.team) c.fillQuiet else c.primary.copy(alpha = 0.12f), RoundedCornerShape(EnsydoTokens.radius.card))
                .padding(horizontal = 14.dp, vertical = 10.dp),
        ) {
            Txt(m.text, Type.body, c.foreground, maxLines = Int.MAX_VALUE)
        }
        val attached = listOfNotNull(
            if (m.screenshot) stringResource(R.string.feedback_screenshot) else null,
            if (m.error) stringResource(R.string.feedback_attached_error) else null,
        )
        if (attached.isNotEmpty()) {
            Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Ico(LucidePaths.Paperclip, c.mutedForeground, 12.dp)
                Txt(attached.joinToString(" · "), Type.xs, c.mutedForeground)
            }
        }
    }
}

/** The message's day, as the phone writes dates. */
@Composable
private fun day(iso: String): String = remember(iso) { written(iso, DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) }

/** The message's day and time. */
@Composable
private fun moment(iso: String): String = remember(iso) { written(iso, DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)) }

private fun written(iso: String, how: DateTimeFormatter): String = runCatching { how.format(Instant.parse(iso).atZone(ZoneId.systemDefault())) }.getOrDefault("")
