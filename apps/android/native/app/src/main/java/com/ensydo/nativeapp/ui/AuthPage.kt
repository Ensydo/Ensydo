package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.ArrowLeft
import com.ensydo.nativeapp.ui.tokens.FontWeights

/** What a page's own parts keep to the sides: with the page's 4 dp they line up at 16 dp, as a [FieldGroup] and a [SheetField] there. */
internal val PAGE_INSET = 12.dp

/** No wider than this on a tablet, as the first screen. */
private val PAGE_WIDTH = 416.dp

/**
 * One of the sign-in's pages ([SignInPages]): the back arrow on a row of its own (none: the page has to
 * be finished), a large [title] with [sub] under it, [content], and at the bottom what goes on from here
 * ([foot]). Grey ground, white fields. What doesn't fit scrolls, the foot with it.
 */
@Composable
internal fun AuthPage(
    title: String,
    tag: String,
    onBack: (() -> Unit)?,
    backTag: String = "page-back",
    backEnabled: Boolean = true,
    sub: String? = null,
    subTag: String? = null,
    foot: @Composable ColumnScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit = {},
) = CompositionLocalProvider(LocalColors provides LocalColors.current.greyPage) {
    val c = LocalColors.current
    BoxWithConstraints(
        Modifier.fillMaxSize().background(c.background).windowInsetsPadding(WindowInsets.safeDrawing).semantics { paneTitle = title }.testTag(tag),
        contentAlignment = Alignment.TopCenter,
    ) {
        // (Inside something that scrolls itself the page is as tall as it needs.)
        val whole = constraints.hasBoundedHeight
        Column(
            Modifier
                .then(if (whole) Modifier.verticalScroll(rememberScrollState()).heightIn(min = maxHeight) else Modifier)
                .widthIn(max = PAGE_WIDTH)
                .fillMaxWidth(),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp)) {
                Box(Modifier.height(56.dp).padding(start = 2.dp), contentAlignment = Alignment.CenterStart) {
                    if (onBack != null) {
                        val back = stringResource(R.string.action_back)
                        PressBox(
                            onClick = onBack,
                            shape = CircleShape,
                            enabled = backEnabled,
                            modifier = Modifier.size(44.dp).graphicsLayer { alpha = if (backEnabled) 1f else 0.5f }.testTag(backTag).semantics { contentDescription = "$back: $title" },
                        ) { Ico(LucidePaths.ArrowLeft, c.foreground, 22.dp) }
                    }
                }
                Txt(title, Type.title, c.foreground, Modifier.padding(start = PAGE_INSET, end = PAGE_INSET, top = 4.dp, bottom = 8.dp).semantics { heading() }, maxLines = Int.MAX_VALUE)
                if (sub != null) PageText(sub, subTag)
                Spacer(Modifier.height(8.dp))
                content()
            }
            Column(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 24.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                content = foot,
            )
        }
    }
}

/** What a page says on its ground: under its title, or between its parts. */
@Composable
internal fun PageText(text: String, tag: String? = null, modifier: Modifier = Modifier) = Txt(
    text,
    Type.row,
    LocalColors.current.mutedForeground,
    modifier.padding(horizontal = PAGE_INSET, vertical = 2.dp).then(if (tag != null) Modifier.testTag(tag) else Modifier),
    maxLines = Int.MAX_VALUE,
)

/** A large quiet icon in the middle of a page that only waits (the browser, the mail). */
@Composable
internal fun PagePicture(icon: List<String>) =
    Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Ico(icon, LocalColors.current.mutedForeground, 64.dp) }

/** The page's main button, in its foot. */
@Composable
internal fun PagePrimary(text: String, tag: String, enabled: Boolean = true, destructive: Boolean = false, onClick: () -> Unit) =
    PrimaryButton(text, tag, enabled = enabled, destructive = destructive, modifier = Modifier.fillMaxWidth(), onClick = onClick)

/** The other way on from a page, under [PagePrimary]: white on the grey. */
@Composable
internal fun PageSecondary(text: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) =
    SecondaryButton(text, tag, enabled = enabled, modifier = Modifier.fillMaxWidth(), lines = 2, onPage = true, onClick = onClick)

/** The foot's last line: a quiet [question] and the way there in bold ("New here? **Create an account**"). */
@Composable
internal fun PageAsk(question: String, answer: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    val c = LocalColors.current
    Box(
        Modifier.padding(top = 8.dp).tap(enabled = enabled, onClick = onClick).heightIn(min = 44.dp).padding(horizontal = 12.dp).testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(
            buildAnnotatedString {
                append(question)
                append(' ')
                withStyle(SpanStyle(color = c.foreground, fontWeight = FontWeights.fontSemibold)) { append(answer) }
            },
            style = Type.row.copy(color = c.mutedForeground, textAlign = TextAlign.Center),
        )
    }
}

/** How many digits an authenticator's or an email's code has. */
internal const val CODE_DIGITS = 6

/** What of a typed or pasted text is the code: its digits, no more than there are boxes ("123 456" too). */
internal fun codeDigits(typed: String): String = typed.filter { it in '0'..'9' }.take(CODE_DIGITS)

/**
 * A six-digit code in six boxes. The last digit sends it ([onFull]); the keyboard's Done sends the same
 * one again (the server wasn't reached). It is one field: TalkBack, a paste and the autofill of an SMS or
 * email code ([kind]) see one text. [busy]: one is being checked, it can't be changed meanwhile (the
 * keyboard stays).
 */
@Composable
internal fun CodeField(label: String, value: String, onChange: (String) -> Unit, tag: String, onFull: (String) -> Unit, kind: ContentType? = null, busy: Boolean = false, error: String? = null) {
    val c = LocalColors.current
    var focused by remember { mutableStateOf(false) }
    BasicTextField(
        value = value,
        onValueChange = {
            val next = codeDigits(it)
            if (next != value && !busy) {
                onChange(next)
                if (next.length == CODE_DIGITS) onFull(next)
            }
        },
        singleLine = true,
        textStyle = Type.titleInput.copy(color = Color.Transparent),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { if (value.length == CODE_DIGITS && !busy) onFull(value) }),
        modifier = Modifier
            .padding(horizontal = PAGE_INSET, vertical = 8.dp)
            .fillMaxWidth()
            .onFocusChanged { focused = it.isFocused }
            .testTag(tag)
            .semantics {
                if (kind != null) contentType = kind
                if (error != null) error(error)
            },
        decorationBox = { field ->
            Box {
                // The field itself and its name, unseen: the boxes show what's typed.
                Box(Modifier.alpha(0f)) {
                    Txt(label, Type.meta, Color.Transparent)
                    field()
                }
                Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val shape = RoundedCornerShape(EnsydoTokens.radius.control)
                    repeat(CODE_DIGITS) { i ->
                        val next = focused && i == value.length.coerceAtMost(CODE_DIGITS - 1)
                        Box(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 56.dp)
                                .background(c.item, shape)
                                .then(if (error != null) Modifier.border(2.dp, c.destructive, shape) else if (next) Modifier.border(2.dp, c.primary, shape) else Modifier)
                                .padding(vertical = 8.dp),
                            contentAlignment = Alignment.Center,
                        ) { Txt(value.getOrNull(i)?.toString().orEmpty(), Type.titleInput, if (busy) c.mutedForeground else c.foreground) }
                    }
                }
            }
        },
    )
}
