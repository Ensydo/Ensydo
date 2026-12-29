package com.ensydo.nativeapp.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A page's own search in its header (nlwTtpgs): the header's search button turns into the field,
 * in the title's place; × or Back turns it back into the button and clears what's typed, and so does
 * closing the keyboard with nothing typed. A page
 * under [LocalHeadSearch] has it ([SunkHeader]), in place of the app's search ([LocalPageSearch]).
 * [placeholder] names what it searches, the button too; [tag] is the field's. Made by [rememberHeadSearch].
 */
@Stable
internal class HeadSearch(private val shown: MutableState<Boolean>, private val typed: MutableState<String>, val placeholder: String, val tag: String) {
    val open: Boolean get() = shown.value
    val text: String get() = typed.value

    /** The field takes the focus when it next shows (it was opened, not come back to). */
    var focus by mutableStateOf(false)

    fun show() {
        shown.value = true
        focus = true
    }

    fun type(next: String) {
        typed.value = next
    }

    fun close() {
        shown.value = false
        typed.value = ""
        focus = false
    }
}

/** The search of the page on screen, which is as it was left when the page is come back to. */
internal val LocalHeadSearch = staticCompositionLocalOf<HeadSearch?> { null }

@Composable
internal fun rememberHeadSearch(placeholder: String, tag: String): HeadSearch {
    val shown = rememberSaveable { mutableStateOf(false) }
    val typed = rememberSaveable { mutableStateOf("") }
    val search = remember(placeholder, tag) { HeadSearch(shown, typed, placeholder, tag) }
    // (Registered when it opens, so it comes before a way back of the page's own: Import's sources.)
    if (search.open) BackHandler { search.close() }
    return search
}

/**
 * The header's line with its [search]: [content] (the title and the buttons), and while it's open the
 * field over it at its [place], which ends where the buttons do. The field is the button's own ground,
 * which grows from the buttons' end to the line's start, the magnifier at its front;
 * what's typed and the title fade. All of it is drawn, nothing is laid out again on the way; with Animations off it's there at once.
 */
@Composable
internal fun HeadSearchLine(search: HeadSearch?, t: HeaderTones, place: Modifier, content: @Composable () -> Unit) {
    if (search == null) return content()
    val motion = LocalMotion.current
    val grown = remember { Animatable(if (search.open) 1f else 0f) }
    LaunchedEffect(search.open) { grown.animateTo(if (search.open) 1f else 0f, motion.tween(EnsydoTokens.duration.move, easing = Ease.InOut)) }
    val away by remember { derivedStateOf { grown.value == 0f } }
    val field = search.open || !away
    Box(contentAlignment = Alignment.Center) {
        // (Under the field the page's name isn't read out, and no key reaches the button: it is the field now.)
        Box(if (field) Modifier.focusProperties { canFocus = false }.clearAndSetSemantics { }.graphicsLayer { alpha = (1f - 2f * grown.value).coerceAtLeast(0f) } else Modifier) { content() }
        if (field) Field(search, t, place) { grown.value }
    }
}

/** The field, [grown] from the button (0) to the whole line (1), read while drawing. */
@Composable
private fun Field(search: HeadSearch, t: HeaderTones, modifier: Modifier, grown: () -> Float) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var writing by remember { mutableStateOf(false) }
    var pen by remember { mutableStateOf(false) }
    // Nothing typed: the keyboard closed closes the search with it, so one Back does (tC557qOX), as the app's search does.
    // (Search on the keyboard leaves the field first, and a pen that writes takes the keyboard away.)
    OnKeyboardClosed({ search.open && writing && !pen && search.text.isBlank() }) { search.close() }
    // (Header buttons set to have no ground are only their icons; the field needs one.)
    val fill = if (t.action.alpha == 0f) t.chosen else t.action
    Box(
        modifier
            .fillMaxWidth()
            .height(BAR)
            .drawBehind {
                val at = Offset(startOf(size, grown()), 0f)
                val pill = Size(size.width - at.x, size.height)
                drawLift(c.shadowIsland, at, pill, t.lift)
                drawRoundRect(fill, at, pill, CornerRadius(size.height / 2f))
            }
            .pointerInput(Unit) {
                coroutineScope {
                    var gone: Job? = null
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        gone?.cancel()
                        pen = down.type == PointerType.Stylus
                        try {
                            do {
                                val event = awaitPointerEvent(PointerEventPass.Initial)
                            } while (event.changes.any { it.pressed })
                        } finally {
                            if (pen) gone = launch {
                                delay(KEYBOARD_CALM_MS)
                                pen = false
                            }
                        }
                    }
                }
            }
            // Anywhere on it is the field, and nothing under it is touched.
            .pointerInput(search) { detectTapGestures { if (search.open) focus.requestFocus() } },
    ) {
        Box(Modifier.matchParentSize().graphicsLayer { translationX = startOf(size, grown()) }) {
            Box(Modifier.size(BAR), contentAlignment = Alignment.Center) { Ico(LucidePaths.Search, t.ink, 20.dp) }
        }
        // What's in it comes in the second half, where the ground has got to: nothing of it before the magnifier.
        val inside = Modifier.matchParentSize().padding(start = BAR).graphicsLayer { alpha = (2f * grown() - 1f).coerceAtLeast(0f) }.drawWithContent {
            val from = size.width * (1f - grown())
            if (from == 0f) drawContent() else clipRect(left = from) { this@drawWithContent.drawContent() }
        }
        Row(inside, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                BasicTextField(
                    value = search.text,
                    onValueChange = search::type,
                    enabled = search.open,
                    singleLine = true,
                    textStyle = Type.input.copy(color = t.ink),
                    cursorBrush = SolidColor(c.primary),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    // The keyboard goes, what's found stays.
                    keyboardActions = KeyboardActions(onSearch = { focusManager.clearFocus() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { writing = it.isFocused }.testTag(search.tag),
                    decorationBox = { typed ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            // What it searches is part of the field, unseen once something is typed: TalkBack says
                            // it after that (as SheetField's description).
                            Txt(search.placeholder, Type.input, if (search.text.isEmpty()) t.quiet.readOn(fill, t.ink) else Color.Transparent, maxLines = 1)
                            typed()
                        }
                    },
                )
            }
            HeaderAction(headButton(LucidePaths.X, stringResource(R.string.search_close), "${search.tag}-close", onClick = search::close), t.ink)
        }
    }
    LaunchedEffect(search.focus) {
        if (search.focus) {
            focus.requestFocus()
            keyboard?.show()
            search.focus = false
        }
    }
    LaunchedEffect(search.open) { if (!search.open) focusManager.clearFocus() }
}

/** Where the field's ground starts when it's [grown] that far: at the button, which ends where the line does, then further to the line's start. */
private fun startOf(line: Size, grown: Float) = (line.width - line.height) * (1f - grown)
