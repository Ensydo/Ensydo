package com.ensydo.nativeapp.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Immutable
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.unit.DpSize
import com.ensydo.nativeapp.CardAttachment
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.AttachLaunchers
import com.ensydo.nativeapp.AttachSources
import com.ensydo.nativeapp.CommentFiles
import com.ensydo.nativeapp.CommentFilesState
import com.ensydo.nativeapp.core.FilesNote
import com.ensydo.nativeapp.ui.lucide.X
import java.text.NumberFormat
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.first
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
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

/**
 * An edit of a comment under way: its text so far ([body]), and what the comment said as it began ([was]). The comment's
 * [task] and when it was written ([at]) find it again once the task is moved to another list. [again]: it was saved, which
 * failed: the comment's editor opens with it again (a new number each time, as the same words may fail twice).
 */
@Immutable
data class CommentEdit(val body: String, val was: String, val task: String = "", val at: String? = null, val again: Int = 0)

/**
 * The [edits] begun on comments of this task while it had one of its former ids: moved to another list (by another device,
 * say, which closes its card), its comments are new ones there. Or typed on in as the user moved it here, when the card is
 * [task] already and shows the old comments until that's read. By the comment each is of now, the comment it was of (8nq2R9Xq).
 */
// @feature:comments.reply-edit-delete
internal fun movedEdits(edits: Map<String, CommentEdit>, comments: CardComments, task: String): Map<String, String> {
    // (Never moved: a comment that's gone was deleted.)
    if (comments.former.isEmpty()) return emptyMap()
    val here = comments.comments.filter { it.own && it.id !in edits }
    val shown = comments.comments.mapTo(mutableSetOf()) { it.id }
    return edits.entries.filter { it.key !in shown && it.value.at != null && (it.value.task == task || it.value.task in comments.former) }.mapNotNull { (id, edit) ->
        // (Several of one moment, an import's: the one that says what this one did.)
        val same = here.filter { it.at == edit.at }
        (same.singleOrNull() ?: same.firstOrNull { it.body == edit.was })?.let { it.id to id }
    }.toMap()
}

/** What a comment's controls do: the core's `comments` events, the draft kept (the screens' `commentDraft`), a comment's link copied. */
class CommentActions(
    val onDraft: (String) -> Unit,
    val onSend: (String) -> Unit,
    /** The edit's text, and the one it was typed over. */
    val onEdit: (comment: CardComment, body: String, was: String) -> Unit,
    val onDelete: (comment: CardComment) -> Unit,
    /** The comments were shown: read up to the card's `readUpTo`. */
    val onRead: (String) -> Unit,
    /** Copy the link to the comment with this code (the task's link with `#c-<code>`). */
    val onCopyLink: (code: String) -> Unit = {},
    /** The comment a link asked for was shown, or won't come: it's not asked for again. */
    val onAimed: () -> Unit = {},
    /** The edit of a comment as typed so far, kept until it's saved or cancelled (null). */
    val onEditing: (id: String, edit: CommentEdit?) -> Unit = { _, _ -> },
    /** Files with comments: picking them, and opening a comment's; null: none (no picker here). */
    val files: CommentFileActions? = null,
)

/**
 * What a comment's files do (comments.add): [taking] takes a photo or a scan or picks photos or
 * files for the next comment (the attach launchers, for [com.ensydo.nativeapp.CommentFiles.itemOf]
 * the task), as the card's paperclip does where this phone has them ([sources]), [onUnpick]
 * takes one off before it's sent, [onOpen] opens a comment's file in the viewer; [ended] is how
 * the files flows ended (an open that failed says so under its comment).
 */
@Immutable
class CommentFileActions(
    val taking: AttachTaking?,
    /** What the paperclip offers beyond the pickers on this phone (the camera, the scanner): the card's. */
    val sources: AttachSources = AttachSources(),
    val onUnpick: (uri: String) -> Unit,
    val onOpen: (comment: String, file: CardAttachment, among: List<CardAttachment>, own: Boolean) -> Unit,
    val ended: SharedFlow<FilesNote.Done>? = null,
)

/**
 * A task's comments on its card (the web's TaskComments.svelte): a heading, the comments oldest
 * first (avatar, who, how long ago, a dot on the ones new to the user; the user's own have a menu
 * to edit or delete them), then the field to write one, kept as a draft until it's sent.
 *
 * Nothing of it where there's no one to write to and nothing written ([CardComments.shown], 7LkRk0aN),
 * until it's asked for (the menu's Comment); never while something here isn't sent.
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
    /** The files picked for the next comment, and how sending them goes. */
    files: CommentFilesState = CommentFilesState(),
    /** The attachments being opened (their ids): a spinner where their badge is. */
    opening: Set<String> = emptySet(),
    /** The edits begun and not saved, by comment: they're open again with the card. */
    edits: Map<String, CommentEdit> = emptyMap(),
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
    // Asked for, or written in: it stays while the card is open, emptied or sent too.
    var started by rememberSaveable(taskId) { mutableStateOf(false) }
    val unsent = draft.isNotEmpty() || files != CommentFilesState()
    LaunchedEffect(unsent) { if (unsent) started = true }
    LaunchedEffect(jump.asked) {
        if (jump.asked == 0) return@LaunchedEffect
        val from = jump.at()
        if (fresh.isNotEmpty() && !shownNew) {
            shownNew = true
            firstNew.bringIntoView()
            if (jump.at() != from) return@LaunchedEffect
        }
        started = true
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
        // Until the notes above are drawn the comments have no place to scroll to. Scrolled by hand
        // meanwhile: it's only lit, not pulled to.
        val from = jump.at()
        snapshotFlow { jump.shown() }.first { it }
        val stayed = jump.at() == from
        // The card's own move first (the web's afterMotion): then it's where it stays.
        withFrameNanos {}
        withFrameNanos {}
        if (stayed) aimedAt.bringIntoView()
        lit = id to ((lit?.second ?: 0) + 1)
        target = null
    }
    val movedHere = remember(edits, comments, taskId) { movedEdits(edits, comments, taskId) }
    LaunchedEffect(movedHere) {
        movedHere.forEach { (id, before) ->
            edits[before]?.let { actions.onEditing(id, it.copy(task = taskId)) }
            actions.onEditing(before, null)
        }
    }
    if (!comments.shown && comments.comments.isEmpty() && !started && !unsent) return
    Column(modifier.fillMaxWidth().testTag("detail-comments"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Txt(
            stringResource(R.string.comments),
            Type.xs.copy(fontWeight = FontWeights.fontMedium),
            c.mutedForeground,
            Modifier.semantics { heading() }.testTag("comments-heading"),
        )
        val first = comments.comments.firstOrNull { it.id in fresh }?.id
        comments.comments.forEach {
            key(it.id) {
                Box(
                    Modifier
                        .then(if (it.id == first) Modifier.bringIntoViewRequester(firstNew) else Modifier)
                        .then(if (it.id == target) Modifier.bringIntoViewRequester(aimedAt) else Modifier),
                ) {
                    CommentRow(taskId, it, it.id in fresh || it.unread, actions, notesCore, lit = lit?.takeIf { l -> l.first == it.id }?.second ?: 0, opening = opening, kept = edits[it.id] ?: movedHere[it.id]?.let(edits::get))
                }
            }
        }
        // A new field once the core's card is in, to open with the draft kept for the task;
        // not under the fingers once they typed in it.
        var typed by remember(taskId) { mutableStateOf(false) }
        var opened by remember(taskId) { mutableStateOf(comments.loaded) }
        if (comments.loaded && !typed && !opened) opened = true
        key(opened) {
            Composer(taskId, draft, actions, notesCore, reply = comments.comments.isNotEmpty(), write = write, files = files) { typed = true }
        }
    }
}

/** Taps on the card's comments chip, where the card is scrolled to, and whether it shows its comments yet (state: they come with its notes). */
@Stable
class CommentsJump(val at: () -> Int = { 0 }, val shown: () -> Boolean = { true }) {
    var asked by mutableStateOf(0)
}

val LocalCommentsJump = staticCompositionLocalOf { CommentsJump() }

// @feature:comments.reply-edit-delete
@Composable
private fun CommentRow(taskId: String, comment: CardComment, new: Boolean, actions: CommentActions, notesCore: NotesCore, lit: Int = 0, opening: Set<String> = emptySet(), kept: CommentEdit? = null) {
    val c = LocalColors.current
    var editing by rememberSaveable(comment.id) { mutableStateOf(kept?.body?.takeIf { comment.own }) }
    // What it said as the edit began: another device may change it meanwhile.
    var was by rememberSaveable(comment.id) { mutableStateOf(kept?.was ?: comment.body) }
    // Only where the user began it now: one open again with its card doesn't bring up the keyboard.
    var begun by remember(comment.id) { mutableStateOf(false) }
    val edited = { text: String? ->
        editing = text
        actions.onEditing(comment.id, text?.takeIf { it != was }?.let { CommentEdit(it, was, taskId, comment.at) })
    }
    // Android ended the app during the edit: it's typed on in here, and known again, so it goes along when its task is moved (8nq2R9Xq).
    LaunchedEffect(Unit) { if (kept == null && editing != null) edited(editing) }
    // Saved, and it failed: nothing typed is lost.
    LaunchedEffect(kept) {
        // (An editor opened since is taken only while nothing was typed in it.)
        if (kept != null && kept.again > 0 && comment.own && (editing == null || editing == was)) {
            was = kept.was
            editing = kept.body
        }
    }
    var menu by remember { mutableStateOf(false) }
    // @feature:comments.links
    // Lit by a link to it (the web's row-flash, its LIT_MS): up, then fading out.
    val flash = remember { Animatable(0f) }
    val motion = LocalMotion.current
    LaunchedEffect(lit) {
        if (lit == 0) return@LaunchedEffect
        // Without motion it's lit and then not, for as long.
        if (motion.reduced) {
            flash.snapTo(1f)
            delay(LIT_MS.toLong())
            flash.snapTo(0f)
            return@LaunchedEffect
        }
        flash.snapTo(0f)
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
                if (comment.files.isNotEmpty()) CommentFilesList(comment, actions.files, opening)
            } else {
                NotesEditor(markdown = edit, onChange = { if (editing != null) edited(it) }, core = notesCore, links = LocalNoteLinks.current, autofocus = begun, modifier = Modifier.testTag("comment-editor-${comment.id}"))
                // (4 under them: the next comment's icons reach that far over it, NpTdkIHp.)
                Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.End) {
                    TextButton({ edited(null) }, Modifier.testTag("comment-cancel-${comment.id}")) { Text(stringResource(R.string.action_cancel), color = c.foreground) }
                    TextButton(
                        {
                            // First: one that fails at once is open again.
                            edited(null)
                            actions.onEdit(comment, edit, was)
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
                    .requiredSize(48.dp)
                    .tap {
                        actions.onCopyLink(comment.code)
                        copied++
                    }
                    .semantics { contentDescription = label }
                    .announced()
                    .testTag("comment-link-${comment.id}"),
                contentAlignment = Alignment.Center,
            ) { Ico(if (copied > 0) LucidePaths.Check else LucidePaths.Link2, c.mutedForeground, 16.dp) }
        }
        if (comment.own && editing == null) {
            val label = stringResource(R.string.comment_menu)
            // Up over the header line, so it doesn't make the user's own header taller.
            // (20 from Copy link with the row's 10: each has a finger's 48 around its icon, over the space beside it, NpTdkIHp.)
            Box(Modifier.padding(start = 10.dp).offset(y = (-6).dp)) {
                Box(
                    Modifier
                        .size(MENU.dp)
                        .requiredSize(48.dp)
                        .tap { menu = true }
                        .semantics { contentDescription = label }
                        .testTag("comment-menu-${comment.id}"),
                    contentAlignment = Alignment.Center,
                ) { Ico(LucidePaths.Ellipsis, c.mutedForeground, 16.dp) }
                EnsydoMenu(menu, { menu = false }) {
                    EnsydoMenuItem(stringResource(R.string.comment_edit), "comment-edit-${comment.id}", icon = LucidePaths.Pencil) {
                        begun = true
                        was = comment.body
                        editing = comment.body
                    }
                    MenuLine()
                    EnsydoMenuItem(stringResource(R.string.comment_delete), "comment-delete-${comment.id}", icon = LucidePaths.Trash2, destructive = true) { actions.onDelete(comment) }
                }
            }
        }
    }
}

/** The field to write a comment in, its draft kept as it's typed, and its send button once it has words or files. */
// @feature:comments.draft
@Composable
private fun Composer(
    taskId: String,
    draft: String,
    actions: CommentActions,
    notesCore: NotesCore,
    reply: Boolean,
    write: Int,
    files: CommentFilesState = CommentFilesState(),
    typed: () -> Unit,
) {
    val c = LocalColors.current
    // A new field for each task and after each send: the editor doesn't reload a text it had before
    // (its "" from when it opened).
    var sent by remember(taskId) { mutableStateOf(0) }
    // The jump the last send came after: the new field takes no focus of its own.
    var written by remember(taskId) { mutableStateOf(0) }
    // Whether the field shown was sent: its editor can still report a change late, after the
    // send, which isn't kept (it would bring the comment sent back as a draft).
    val shownSent = remember(taskId) { arrayOfNulls<BooleanArray>(1) }
    // @feature:comments.add
    // A comment with files keeps its text until it's written: then a new, empty field.
    var cleared by remember(taskId) { mutableStateOf(0) }
    var wasSending by remember(taskId) { mutableStateOf(files.sending) }
    val justWritten = wasSending && !files.sending && files.files.isEmpty()
    LaunchedEffect(files.sending, files.files.isEmpty()) {
        if (justWritten) cleared++
        wasSending = files.sending
    }
    val send = stringResource(R.string.comment_send)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .background(c.muted, RoundedCornerShape(Radii.radiusLg))
                .padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)
                // @feature:attachments.add
                .commentPaste(taskId, actions.files?.taking != null)
                .testTag("comment-composer"),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                val placeholder = stringResource(if (reply) R.string.comment_reply else R.string.comment_placeholder)
                key(taskId, sent, write, cleared) {
                    val wasSent = remember { BooleanArray(1) }
                    SideEffect { shownSent[0] = wasSent }
                    // The text goes with the files: it can't change until they're up (or failed), so
                    // nothing typed meanwhile is lost.
                    if (files.sending) {
                        NotesView(draft, notesCore, Modifier.weight(1f).padding(vertical = 4.dp).testTag("comment-field"))
                    } else {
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
                }
                // At the middle of a one-line comment, at any text size.
                val middle = Modifier.padding(bottom = (lineGrowth(Type.row) / 2).coerceAtLeast(0.dp))
                // @feature:comments.add
                // A photo, a scan, photos, files or a new drawing to go with it (the web's paperclip, its sheet's entries).
                actions.files?.let { f ->
                    if (f.taking != null && !files.sending) {
                        CardAttachButton(f.taking, middle, sources = f.sources, tag = "comment-attach", size = DpSize(MENU.dp, MENU.dp), icon = 16.dp)
                        Spacer(Modifier.width(4.dp))
                    }
                }
                val ready = !files.sending && (draft.isNotBlank() || files.files.isNotEmpty())
                Box(
                    middle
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
            if (files.files.isNotEmpty()) PickedFiles(files, actions.files?.onUnpick)
            if (files.sending) SendProgress(files.fraction)
        }
        files.problem?.let(::attachFailedWord)?.let { word ->
            Txt(stringResource(word), Type.body, c.destructive, Modifier.padding(start = 4.dp).announced().testTag("comment-error"), maxLines = 3)
        }
        // @feature:comments.add
        // The camera or the scanner gave nothing (as the card says for its own).
        actions.files?.ended?.let { rememberAttachErrors(it, CommentFiles.itemOf(taskId)) }.orEmpty().forEach { e ->
            Txt(e, Type.body, c.destructive, Modifier.padding(start = 4.dp).announced().testTag("comment-error"), maxLines = 3)
        }
    }
}

/** The files picked for the next comment (the web's chips under the field): each name, with ✕ to take it off until it's sending. */
// @feature:comments.add
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickedFiles(files: CommentFilesState, onUnpick: ((String) -> Unit)?) {
    val c = LocalColors.current
    FlowRow(
        Modifier.fillMaxWidth().padding(end = 6.dp, bottom = 2.dp).testTag("comment-files"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        files.files.forEach { f ->
            Row(
                Modifier.background(c.fillQuiet, RoundedCornerShape(Radii.radiusMd)).padding(start = 8.dp, end = 2.dp).testTag("comment-file"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(f.name, Type.xs, c.foreground, Modifier.weight(1f, fill = false).padding(vertical = 4.dp), maxLines = 1)
                if (onUnpick != null && !files.sending) {
                    val remove = stringResource(R.string.attachment_remove_named, f.name)
                    Box(
                        Modifier.size(24.dp).semantics { contentDescription = remove }.tap { onUnpick(f.uri) }.testTag("comment-file-remove"),
                        contentAlignment = Alignment.Center,
                    ) { Ico(LucidePaths.X, c.mutedForeground, 12.dp) }
                } else {
                    Spacer(Modifier.width(6.dp))
                }
            }
        }
    }
}

/** How far the comment's files are (the web's bar and share under the field). */
// @feature:comments.add
@Composable
private fun SendProgress(fraction: Float) {
    val c = LocalColors.current
    val label = stringResource(R.string.attachments_uploading)
    Row(
        Modifier.fillMaxWidth().padding(end = 6.dp, bottom = 2.dp).semantics { contentDescription = label }.testTag("comment-upload-progress"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.weight(1f).height(4.dp).background(c.border, RoundedCornerShape(Radii.radiusSm))) {
            Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(c.primary, RoundedCornerShape(Radii.radiusSm)))
        }
        // As the language writes a share ("42%", "42 %"): the web's formatProgress.
        Txt(NumberFormat.getPercentInstance().format(fraction.toDouble()), Type.xs, c.mutedForeground)
    }
}

/**
 * A comment's files (the web's `small` AttachmentList under its text): pictures and videos as tiles,
 * documents as pages, recordings as players, the others as rows; each opens in the viewer, without Remove.
 */
// @feature:comments.add
@Composable
private fun CommentFilesList(comment: CardComment, files: CommentFileActions?, opening: Set<String>) {
    val c = LocalColors.current
    val errors = files?.ended?.let { rememberAttachErrors(it, comment.id) }.orEmpty()
    Column(Modifier.fillMaxWidth().padding(top = 4.dp).testTag("comment-attachments-${comment.id}"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        val player = LocalAudio.current
        // The card's previews (the audio's are the same); none: every file but a recording keeps its row.
        val previews = LocalPreviews.current ?: player?.previews
        // @feature:attachments.viewer
        val open = files?.let { f -> { file: CardAttachment -> f.onOpen(comment.id, file, comment.files, comment.own) } }
        val tiles = if (previews == null) emptyList() else comment.files.filter(::isTile)
        val pages = if (previews == null) emptyList() else comment.files.filter(::isPage)
        val sounds = if (player == null) emptyList() else comment.files.filter(::isAudio)
        CompositionLocalProvider(LocalPreviews provides previews) {
            if (tiles.isNotEmpty()) Box(Modifier.padding(bottom = 4.dp)) { MediaGrid(comment.id, tiles, emptyList(), opening, open, onRemove = null, small = true) }
            if (pages.isNotEmpty()) Box(Modifier.padding(bottom = 4.dp)) { PageStrip(comment.id, pages, opening, open, onRemove = null, small = true) }
            sounds.forEach { a -> key(a.id) { AudioRow(comment.id, a, small = true) } }
        }
        val rows = comment.files.filter { it !in tiles && it !in pages && it !in sounds }
        if (rows.isNotEmpty()) Column { rows.forEach { a -> AttachmentRow(a, a.id in opening, open, onRemove = null) } }
        errors.forEach { e -> Txt(e, Type.body, c.destructive, Modifier.padding(start = 4.dp).announced().testTag("attach-error"), maxLines = 3) }
    }
}

/** The app's [CommentFileActions] for [task]'s comments: its launchers pick for the comment, its viewer opens a comment's files. */
// @feature:comments.add
fun commentFileActions(vm: AppViewModel, task: String, launchers: AttachLaunchers?, sources: AttachSources, drawingName: String, editable: Boolean = true) = CommentFileActions(
    // @feature:attachments.drawing
    taking = launchers?.taking(CommentFiles.itemOf(task)) {
        vm.newDrawing(CommentFiles.itemOf(task), drawingName, vm.commentFiles.pending.value[task]?.files.orEmpty().map { it.name })
    },
    sources = sources,
    onUnpick = { uri -> vm.commentFiles.remove(task, uri) },
    // @feature:comments.add
    // A picture on the user's own comment can be edited (the web's `onedit`), not on a list that's only looked at: the edited copy takes its place.
    onOpen = { comment, file, among, own -> vm.viewer.open(comment, file, removable = false, among = among, editable = own && editable) },
    ended = vm.files.ended,
)

/**
 * The files picked for [task]'s next comment while it had one of the [former] ids go along with it, however it was
 * moved: undone, from its list, or on another device. Also one a camera or picker opened before the move brings only now.
 */
// @feature:comments.add
// @feature:tasks.move
@Composable
internal fun FollowCommentFiles(files: CommentFiles, task: String, former: List<String>) {
    val pending by files.pending.collectAsState()
    LaunchedEffect(files, task, former, pending) {
        // (The newest first in the end: each one's go before those here.)
        former.forEach { files.moved(it, task) }
    }
}

/** The author's avatar (the web's size-7). */
private const val AVATAR = 28

/** What the link's, the menu's and the send button take (size-7). */
private const val MENU = 28

/** How long a comment a link opened stays lit (the web's LIT_MS). */
private const val LIT_MS = 1600

/** How long a link's comment is waited for once its card shows (the web's WAIT_MS). */
private const val AIM_WAIT_MS = 60_000L

/** How long the link button says Copied. */
private const val COPIED_MS = 1500L
