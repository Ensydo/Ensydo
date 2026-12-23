package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardComment
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.links.CommentAim
import com.ensydo.nativeapp.notes.LocalNoteLinks
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesEditor
import com.ensydo.nativeapp.notes.NotesView
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Link2
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import kotlinx.coroutines.delay

/** What a comment's controls do: the core's `comments` events, the draft kept (the screens' `commentDraft`), a comment's link copied. */
class CommentActions(
    val onDraft: (String) -> Unit,
    val onSend: (String) -> Unit,
    val onEdit: (id: String, body: String) -> Unit,
    val onDelete: (id: String) -> Unit,
    /** The comments were shown: read up to the card's `readUpTo`. */
    val onRead: (String) -> Unit,
    /** Copy the link to the comment with this code (the task's link with `#c-<code>`). */
    val onCopyLink: (code: String) -> Unit = {},
    /** The comment a link asked for was shown, or won't come: it's not asked for again. */
    val onAimed: () -> Unit = {},
)

/**
 * A task's comments on its card (the web's TaskComments.svelte): a heading, the comments oldest
 * first (avatar, who, how long ago, a dot on the ones new to the user; the user's own have a menu
 * to edit or delete them), then the field to write one, kept as a draft until it's sent.
 */
// @feature:comments.add
@Composable
fun CardCommentsSection(
    taskId: String,
    comments: CardComments,
    draft: String,
    actions: CommentActions,
    notesCore: NotesCore,
    modifier: Modifier = Modifier,
    aim: CommentAim? = null,
) {
    val c = LocalColors.current
    // The ones new when the card opened keep their dot while it's open, after they're marked read
    // (the web's `fresh`).
    var fresh by remember(taskId) { mutableStateOf(emptySet<String>()) }
    // The comments chip: to the first new one, once; else (or when it's in view already) to the
    // field, to write in (the web's `reveal`).
    val jump = LocalCommentsJump.current
    val firstNew = remember(taskId) { BringIntoViewRequester() }
    var shownNew by remember(taskId) { mutableStateOf(false) }
    var write by remember(taskId) { mutableStateOf(0) }
    LaunchedEffect(jump.asked) {
        if (jump.asked == 0) return@LaunchedEffect
        val from = jump.at()
        if (fresh.isNotEmpty() && !shownNew) {
            shownNew = true
            firstNew.bringIntoView()
            if (jump.at() != from) return@LaunchedEffect
        }
        write++
    }
    val read by rememberUpdatedState(actions.onRead)
    // @feature:comments.unread
    LaunchedEffect(comments.readUpTo) {
        val upTo = comments.readUpTo ?: return@LaunchedEffect
        fresh = fresh + comments.comments.filter { it.unread }.map { it.id }
        read(upTo)
    }
    // @feature:comments.links
    // A link to one comment opened (the web's comment-links): once the card shows it, it's
    // scrolled to and lit for a moment. Not there within a minute: let go.
    val aimedHere = aim?.takeIf { it.task == taskId }
    val aimedId = aimedHere?.let { a -> comments.comments.firstOrNull { it.code == a.code }?.id }
    val aimed by rememberUpdatedState(actions.onAimed)
    val aimedAt = remember(taskId) { BringIntoViewRequester() }
    var target by remember(taskId) { mutableStateOf<String?>(null) }
    var lit by remember(taskId) { mutableStateOf<Pair<String, Int>?>(null) }
    LaunchedEffect(aimedId) {
        if (aimedId == null) return@LaunchedEffect
        target = aimedId
        aimed()
    }
    LaunchedEffect(aimedHere) {
        if (aimedHere == null) return@LaunchedEffect
        delay(AIM_WAIT_MS)
        aimed()
    }
    // The card closed before it showed the comment: let go.
    val aimNow by rememberUpdatedState(aim)
    DisposableEffect(taskId) {
        onDispose { if (aimNow?.task == taskId) aimed() }
    }
    LaunchedEffect(target) {
        val id = target ?: return@LaunchedEffect
        // The card's own move first (the web's afterMotion): then it's where it stays.
        withFrameNanos {}
        withFrameNanos {}
        aimedAt.bringIntoView()
        lit = id to ((lit?.second ?: 0) + 1)
        target = null
    }
    Column(modifier.fillMaxWidth().testTag("detail-comments"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Txt(
            stringResource(R.string.comments),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.mutedForeground,
            Modifier.testTag("comments-heading"),
        )
        val first = comments.comments.firstOrNull { it.id in fresh }?.id
        comments.comments.forEach {
            key(it.id) {
                Box(
                    Modifier
                        .then(if (it.id == first) Modifier.bringIntoViewRequester(firstNew) else Modifier)
                        .then(if (it.id == target) Modifier.bringIntoViewRequester(aimedAt) else Modifier),
                ) {
                    CommentRow(it, it.id in fresh || it.unread, actions, notesCore, lit = lit?.takeIf { l -> l.first == it.id }?.second ?: 0)
                }
            }
        }
        // A new field once the core's card is in, to open with the draft kept for the task;
        // not under the fingers once they typed in it.
        var typed by remember(taskId) { mutableStateOf(false) }
        var opened by remember(taskId) { mutableStateOf(comments.loaded) }
        if (comments.loaded && !typed && !opened) opened = true
        key(opened) {
            Composer(taskId, draft, actions, notesCore, reply = comments.comments.isNotEmpty(), write = write) { typed = true }
        }
    }
}

/** Taps on the card's comments chip, and where the card is scrolled to. */
@Stable
class CommentsJump(val at: () -> Int = { 0 }) {
    var asked by mutableStateOf(0)
}

val LocalCommentsJump = staticCompositionLocalOf { CommentsJump() }

// @feature:comments.reply-edit-delete
@Composable
private fun CommentRow(comment: CardComment, new: Boolean, actions: CommentActions, notesCore: NotesCore, lit: Int = 0) {
    val c = LocalColors.current
    var editing by rememberSaveable(comment.id) { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    // @feature:comments.links
    // Lit by a link to it (the web's row-flash, its LIT_MS): up, then fading out.
    val flash = remember { Animatable(0f) }
    val motion = LocalMotion.current
    LaunchedEffect(lit) {
        if (lit == 0) return@LaunchedEffect
        flash.snapTo(if (motion.reduced) 1f else 0f)
        flash.animateTo(1f, motion.tween(LIT_MS / 4, easing = Ease.CssEaseOut))
        flash.animateTo(0f, motion.tween(LIT_MS - LIT_MS / 4, easing = Ease.CssEaseOut))
    }
    val tint = c.state.copy(alpha = if (c.dark) 0.18f else 0.12f)
    val around = with(androidx.compose.ui.platform.LocalDensity.current) { Offset(8.dp.toPx(), 4.dp.toPx()) }
    val corner = with(androidx.compose.ui.platform.LocalDensity.current) { Radii.radiusLg.toPx() }
    Row(
        Modifier
            .fillMaxWidth()
            .drawBehind {
                if (flash.value > 0f) {
                    drawRoundRect(
                        tint.copy(alpha = tint.alpha * flash.value),
                        topLeft = Offset(-around.x, -around.y),
                        size = Size(size.width + 2 * around.x, size.height + 2 * around.y),
                        cornerRadius = CornerRadius(corner),
                    )
                }
            }
            .testTag("comment-${comment.id}"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PersonAvatar(comment.author, AVATAR.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val who = when {
                    comment.own -> stringResource(R.string.comment_you)
                    comment.author.name.isNotEmpty() -> comment.author.name
                    else -> stringResource(R.string.comment_someone)
                }
                Txt(who, Type.xs.copy(fontWeight = FontWeight.SemiBold), c.foreground, Modifier.weight(1f, fill = false))
                val ago = timeAgo(comment.ago)
                Txt(if (comment.edited) "$ago · ${stringResource(R.string.comment_edited)}" else ago, Type.xs, c.mutedForeground)
                if (new) {
                    Box(Modifier.size(6.dp).background(c.primary, CircleShape).testTag("comment-new-${comment.id}"))
                    Txt(stringResource(R.string.comment_new), Type.xs, c.primaryText)
                }
            }
            val edit = editing
            if (edit == null) {
                NotesView(comment.body, notesCore, Modifier.testTag("comment-body-${comment.id}"))
            } else {
                NotesEditor(markdown = edit, onChange = { editing = it }, core = notesCore, links = LocalNoteLinks.current, autofocus = true, modifier = Modifier.testTag("comment-editor-${comment.id}"))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton({ editing = null }, Modifier.testTag("comment-cancel-${comment.id}")) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
                    TextButton(
                        {
                            actions.onEdit(comment.id, edit)
                            editing = null
                        },
                        Modifier.testTag("comment-save-${comment.id}"),
                    ) { Text(stringResource(R.string.action_save)) }
                }
            }
        }
        // @feature:comments.links
        // Copy link: a touch screen shows it without hovering (the web's); says Copied for a moment.
        if (editing == null && comment.code.isNotEmpty()) {
            var copied by remember(comment.id) { mutableStateOf(0) }
            LaunchedEffect(copied) {
                if (copied == 0) return@LaunchedEffect
                delay(COPIED_MS)
                copied = 0
            }
            val label = stringResource(if (copied > 0) R.string.link_copied_short else R.string.comment_copy_link)
            Box(
                Modifier
                    .offset(y = (-6).dp)
                    .size(MENU.dp)
                    .tap {
                        actions.onCopyLink(comment.code)
                        copied++
                    }
                    .semantics { contentDescription = label }
                    .testTag("comment-link-${comment.id}"),
                contentAlignment = Alignment.Center,
            ) { Ico(if (copied > 0) LucidePaths.Check else LucidePaths.Link2, c.mutedForeground, 16.dp) }
        }
        if (comment.own && editing == null) {
            val label = stringResource(R.string.comment_menu)
            // Up over the header line, so it doesn't make the user's own header taller.
            Box(Modifier.offset(y = (-6).dp)) {
                Box(
                    Modifier
                        .size(MENU.dp)
                        .tap { menu = true }
                        .semantics { contentDescription = label }
                        .testTag("comment-menu-${comment.id}"),
                    contentAlignment = Alignment.Center,
                ) { Ico(LucidePaths.Ellipsis, c.mutedForeground, 16.dp) }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, shape = RoundedCornerShape(Radii.radiusXl)) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.comment_edit), maxLines = 1) },
                        leadingIcon = { Ico(LucidePaths.Pencil, c.mutedForeground, 18.dp) },
                        onClick = {
                            menu = false
                            editing = comment.body
                        },
                        colors = menuItemColors(),
                        modifier = Modifier.testTag("comment-edit-${comment.id}"),
                    )
                    val destructive = menuItemColors(destructive = true)
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.comment_delete), maxLines = 1) },
                        leadingIcon = { Ico(LucidePaths.Trash2, destructive.leadingIconColor, 18.dp) },
                        onClick = {
                            menu = false
                            actions.onDelete(comment.id)
                        },
                        colors = destructive,
                        modifier = Modifier.testTag("comment-delete-${comment.id}"),
                    )
                }
            }
        }
    }
}

/** The field to write a comment in, its draft kept as it's typed, and its send button once it has words. */
// @feature:comments.draft
@Composable
private fun Composer(taskId: String, draft: String, actions: CommentActions, notesCore: NotesCore, reply: Boolean, write: Int, typed: () -> Unit) {
    val c = LocalColors.current
    // A new field for each task and after each send: the editor doesn't reload a text it had before
    // (its "" from when it opened).
    var sent by remember(taskId) { mutableStateOf(0) }
    // The jump the last send came after: the new field takes no focus of its own.
    var written by remember(taskId) { mutableStateOf(0) }
    // Whether the field shown was sent: its editor can still report a change late, after the
    // send, which isn't kept (it would bring the comment sent back as a draft).
    val shownSent = remember(taskId) { arrayOfNulls<BooleanArray>(1) }
    val send = stringResource(R.string.comment_send)
    Row(
        Modifier
            .fillMaxWidth()
            .background(c.muted, RoundedCornerShape(Radii.radiusLg))
            .padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
            .testTag("comment-composer"),
        verticalAlignment = Alignment.Bottom,
    ) {
        val placeholder = stringResource(if (reply) R.string.comment_reply else R.string.comment_placeholder)
        key(taskId, sent, write) {
            val wasSent = remember { BooleanArray(1) }
            SideEffect { shownSent[0] = wasSent }
            NotesEditor(
                markdown = draft,
                onChange = {
                    if (!wasSent[0]) {
                        typed()
                        actions.onDraft(it)
                    }
                },
                core = notesCore,
                links = LocalNoteLinks.current,
                placeholder = placeholder,
                autofocus = write > written,
                modifier = Modifier.weight(1f).padding(vertical = 4.dp).testTag("comment-field"),
            )
        }
        val ready = draft.isNotBlank()
        Box(
            Modifier
                // At the middle of a one-line comment, at any text size.
                .padding(bottom = (lineGrowth(Type.row) / 2).coerceAtLeast(0.dp))
                .size(MENU.dp)
                .background(if (ready) c.primary else c.fillQuiet, CircleShape)
                .tap(enabled = ready) {
                    shownSent[0]?.set(0, true)
                    actions.onSend(draft)
                    written = write
                    sent++
                }
                .semantics { contentDescription = send }
                .testTag("comment-send"),
            contentAlignment = Alignment.Center,
        ) { Ico(LucidePaths.ArrowUp, if (ready) c.onPrimary else c.mutedForeground, 16.dp) }
    }
}

/** The author's avatar (the web's size-7). */
private const val AVATAR = 28

/** The menu's and the send button's tap (size-7). */
private const val MENU = 28

/** How long a comment a link opened stays lit (the web's LIT_MS). */
private const val LIT_MS = 1600

/** How long a link's comment is waited for once its card shows (the web's WAIT_MS). */
private const val AIM_WAIT_MS = 60_000L

/** How long the link button says Copied. */
private const val COPIED_MS = 1500L
