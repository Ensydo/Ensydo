package com.ensydo.nativeapp.ui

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
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardComment
import com.ensydo.nativeapp.CardComments
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.notes.LocalNoteLinks
import com.ensydo.nativeapp.notes.NotesCore
import com.ensydo.nativeapp.notes.NotesEditor
import com.ensydo.nativeapp.notes.NotesView
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/** What a comment's controls do, all the core's `comments` events but the draft (the shell's). */
class CommentActions(
    val onDraft: (String) -> Unit,
    val onSend: (String) -> Unit,
    val onEdit: (id: String, body: String) -> Unit,
    val onDelete: (id: String) -> Unit,
    /** The comments were shown: read up to the card's `readUpTo`. */
    val onRead: (String) -> Unit,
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
                Box(if (it.id == first) Modifier.bringIntoViewRequester(firstNew) else Modifier) {
                    CommentRow(it, it.id in fresh || it.unread, actions, notesCore)
                }
            }
        }
        Composer(taskId, draft, actions, notesCore, reply = comments.comments.isNotEmpty(), write = write)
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
private fun CommentRow(comment: CardComment, new: Boolean, actions: CommentActions, notesCore: NotesCore) {
    val c = LocalColors.current
    var editing by rememberSaveable(comment.id) { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().testTag("comment-${comment.id}"), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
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
private fun Composer(taskId: String, draft: String, actions: CommentActions, notesCore: NotesCore, reply: Boolean, write: Int) {
    val c = LocalColors.current
    // A new field for each task and after each send: the editor doesn't reload a text it had before
    // (its "" from when it opened).
    var sent by remember(taskId) { mutableStateOf(0) }
    // The jump the last send came after: the new field takes no focus of its own.
    var written by remember(taskId) { mutableStateOf(0) }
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
            NotesEditor(
                markdown = draft,
                onChange = actions.onDraft,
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
