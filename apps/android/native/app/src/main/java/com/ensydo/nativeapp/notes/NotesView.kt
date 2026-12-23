package com.ensydo.nativeapp.notes

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.IntOffset
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.Type
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A note's Markdown only shown, as the editor lays it out (a comment; the web's `MarkdownEditor`
 * with `readonly`): its words can be selected, a tap on a link offers to open or copy it. The core
 * reads it off the main thread; until it has, the Markdown as it is written keeps its place, unseen.
 */
// @feature:comments.links
@Composable
fun NotesView(markdown: String, core: NotesCore, modifier: Modifier = Modifier, links: NoteLinkContext = LocalNoteLinks.current) {
    val read by produceState<Result<NotesModel>?>(null, markdown, core) {
        value = withContext(Dispatchers.Default) { runCatching { NotesModel.parseOpen(core.open(markdown), markdown).shown() } }
    }
    SelectionContainer(modifier) {
        when (val m = read?.getOrNull()) {
            // Unseen while the core reads it, so that no Markdown flashes; seen when it can't be read.
            null -> BasicText(markdown, Modifier.fillMaxWidth(), style = Type.row.copy(color = if (read == null) Color.Transparent else LocalColors.current.foreground))
            else -> NotesEditorContent(m, { true }, { _, _, _ -> }, links = links, readOnly = true)
        }
    }
}

/** The note without the caret and the empty last line the editor writes in (the web's `readonly` has neither). */
internal fun NotesModel.shown(): NotesModel {
    val last = rows.lastOrNull()
    val empty = rows.size > 1 && last != null && last.text.isEmpty() && last.kind == RowKind.Paragraph &&
        last.marker == NoteMarker.None && last.quote == 0 && last.depth == 0 && last.cell == null
    return copy(rows = if (empty) rows.dropLast(1) else rows, caret = null)
}

/** A row's text, only shown: its marks, its chips and its links, each with the menu of a link in a text that isn't edited. */
@Composable
internal fun NoteText(row: NoteRow, index: Int, links: NoteLinkContext, ink: Color, done: Boolean) {
    val c = LocalColors.current
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    var tapped by remember { mutableStateOf<LinkTap?>(null) }
    val text = remember(row, links, c, ink) {
        shownText(row, links, c, ink) { link, from ->
            // A picture opens at once, as a tap on one does in the editor.
            if (link.picture != null) return@shownText links.open(link)
            val l = layout ?: return@shownText links.open(link)
            val at = from.coerceIn(0, l.layoutInput.text.length)
            tapped = LinkTap(link, row.text.substring(link.from, link.to), IntOffset(l.getHorizontalPosition(at, true).roundToInt(), l.getLineBottom(l.getLineForOffset(at)).roundToInt()))
        }
    }
    Box {
        BasicText(
            text,
            Modifier.fillMaxWidth().then(if (row.kind == RowKind.Code) Modifier.codeBox(c) else Modifier).testTag("notes-text-$index"),
            style = NotesLook.style(row, ink, done),
            onTextLayout = { layout = it },
        )
        tapped?.let { tap ->
            // (Another window: its words are no part of a selection in the note.)
            DisableSelection { NoteLinkMenu(tap, onOpen = { links.open(tap.link) }, onSave = null, onRemove = null, onDismiss = { tapped = null }) }
        }
    }
}

/** The row's text as the editor shows it with the caret elsewhere, its links tappable (and TalkBack's links): [onLink] gets one and where its shown text starts. */
internal fun shownText(row: NoteRow, links: NoteLinkContext, c: EnsydoColors, ink: Color, onLink: (NoteLink, Int) -> Unit): AnnotatedString {
    val shown = ChipTransformation(row.links, links, c, null).filter(styled(row.text, row.spans, c, ink, row.links, links))
    return buildAnnotatedString {
        append(shown.text)
        for (link in row.links) {
            if (link.to > row.text.length || link.to <= link.from || link.url == null && link.task == null) continue
            val from = shown.offsetMapping.originalToTransformed(link.from)
            addLink(LinkAnnotation.Clickable("link") { onLink(link, from) }, from, shown.offsetMapping.originalToTransformed(link.to))
        }
    }
}
