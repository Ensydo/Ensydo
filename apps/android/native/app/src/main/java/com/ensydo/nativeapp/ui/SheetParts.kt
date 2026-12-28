package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.EyeOff
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights

@Composable
internal fun SheetTitle(text: String, maxLines: Int = 3) {
    if (LocalSheetLook.current?.joined == true) return SheetHead(text, lines = maxLines)
    Txt(
        text,
        Type.sheetTitle,
        LocalColors.current.foreground,
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
        align = TextAlign.Center,
        maxLines = maxLines,
    )
}

/** A white group of a sheet's form: its fields and what belongs to them (a hint, a link, what was wrong). */
@Composable
internal fun FieldGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = SheetGroup(modifier.padding(horizontal = 12.dp, vertical = 5.dp), content = content)

/** What a form says under a field, inside its group. */
@Composable
internal fun FieldHint(text: String, tag: String? = null, modifier: Modifier = Modifier) {
    Txt(text, Type.meta, LocalColors.current.mutedForeground, modifier.then(if (tag != null) Modifier.testTag(tag) else Modifier), maxLines = Int.MAX_VALUE)
}

/** What a sheet says under its title, on the sheet itself. */
@Composable
internal fun SheetText(text: String, tag: String? = null, modifier: Modifier = Modifier) {
    Txt(text, Type.body, LocalColors.current.mutedForeground, modifier.padding(horizontal = 20.dp, vertical = 4.dp).then(if (tag != null) Modifier.testTag(tag) else Modifier), maxLines = Int.MAX_VALUE)
}

/** What went wrong, said by TalkBack as it comes: in the field's group ([inset] 0) or on the sheet itself (20 dp). */
@Composable
internal fun FormError(text: String, tag: String, inset: Dp = 0.dp) {
    Txt(text, Type.meta, LocalColors.current.destructive, Modifier.padding(horizontal = inset).announced().testTag(tag), maxLines = Int.MAX_VALUE)
}

/** The app's field: its [label] above (null: none, its [placeholder] or the row says it), the quiet fill, no outline. */
@Composable
internal fun SheetField(
    label: String?,
    value: String,
    onChange: (String) -> Unit,
    tag: String,
    /** What it holds, for the system's autofill (a password manager): it fills and saves it. */
    kind: ContentType? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    ime: ImeAction = ImeAction.Next,
    secret: Boolean = false,
    /** The keyboard's capitals: sentences for a name or a text, all of them for a word typed to confirm. */
    capitals: KeyboardCapitalization = KeyboardCapitalization.None,
    modifier: Modifier = Modifier,
    /** The keyboard's Done; null: the default (the keyboard closes). */
    onDone: (() -> Unit)? = null,
    /** Its side margin: 0 in a sheet whose page already has one (the routine editor). */
    inset: Dp = 16.dp,
    /** Shown greyed while it's empty. */
    placeholder: String? = null,
    /** An icon before what's typed (a search's). */
    leading: List<String>? = null,
    /** On the page itself, with an outline instead of the grey (a search, as the web's); on a grey page an item's surface. */
    outlined: Boolean = false,
    /**
     * A button at its end (a search's clear), [ControlsTouch.control] wide. Laid over the field, not in it:
     * a button that goes away inside a text field takes the field's focus and the keyboard with it.
     */
    trailing: (@Composable () -> Unit)? = null,
    /** Off: shown, not typed in (what it's for isn't here yet). */
    enabled: Boolean = true,
    /** What's typed looks like this (a name as a title: [Type.titleInput]). */
    style: TextStyle = Type.input,
    /** What TalkBack calls it when no [label] is shown. */
    description: String? = null,
    /** Off: the keyboard neither corrects nor suggests (a pasted link with a secret in it). */
    autoCorrect: Boolean = true,
    /** What was wrong with what was typed, shown under it by the page: TalkBack says it with the field. */
    error: String? = null,
) {
    val c = LocalColors.current
    // A password shows what's typed on request (the web's PasswordInput): a typo can be seen.
    var shown by rememberSaveable { mutableStateOf(false) }
    Box(modifier.padding(horizontal = inset, vertical = 5.dp)) {
        BasicTextField(
            value = value,
            onValueChange = onChange,
            enabled = enabled,
            singleLine = true,
            textStyle = style.copy(color = if (enabled) c.foreground else c.mutedForeground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(
                keyboardType = keyboard,
                imeAction = ime,
                capitalization = capitals,
                autoCorrectEnabled = autoCorrect,
            ),
            keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = { onDone() }),
            visualTransformation = if (secret && !shown) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier
                .fillMaxWidth()
                .testTag(tag)
                .semantics {
                    if (kind != null) contentType = kind
                    if (error != null) error(error)
                },
            decorationBox = { field ->
                // (The label is part of the field, so TalkBack says it with what's typed.)
                Column {
                    if (label != null) Txt(label, Type.meta, c.mutedForeground, Modifier.padding(bottom = 6.dp))
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .then(
                                RoundedCornerShape(EnsydoTokens.radius.control).let { if (outlined && c.onGrey) Modifier.background(c.item, it) else if (outlined) Modifier.border(1.dp, c.outline, it) else Modifier.background(c.fillQuiet, it) },
                            )
                            .padding(start = 12.dp, end = if (trailing != null) ControlsTouch.control else if (secret) 0.dp else 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (leading != null) Ico(leading, c.mutedForeground, 16.dp, modifier = Modifier.padding(end = 10.dp))
                        Box(Modifier.weight(1f).padding(vertical = 11.dp)) {
                            if (placeholder != null && value.isEmpty()) {
                                Txt(placeholder, style, c.mutedForeground, maxLines = 1)
                            }
                            field()
                            if (!(placeholder != null && value.isEmpty()) && label == null && description != null) {
                                // Unseen, after what's typed, but part of the field like a label: the field's
                                // text is what's typed and this its hint, which TalkBack says after it (a
                                // content description would replace what's typed).
                                Txt(description, style, Color.Transparent, maxLines = 1)
                            }
                        }
                        if (secret) ShowSecret(shown, tag) { shown = !shown }
                    }
                }
            },
        )
        if (trailing != null) Box(Modifier.align(Alignment.CenterEnd)) { trailing() }
    }
}

/** A password field's eye (`<tag>-show`): shows or hides what's typed. */
@Composable
private fun ShowSecret(shown: Boolean, tag: String, onToggle: () -> Unit) {
    val label = stringResource(if (shown) R.string.password_hide else R.string.password_show)
    Box(
        Modifier
            .size(ControlsTouch.control)
            .tap(onClick = onToggle)
            .testTag("$tag-show")
            .semantics {
                contentDescription = label
            },
        contentAlignment = Alignment.Center,
    ) { Ico(if (shown) LucidePaths.EyeOff else LucidePaths.Eye, LocalColors.current.mutedForeground, 16.dp) }
}

/** A search box: the app's field with the magnifier, and an X that clears it while it holds text (`tag-clear`). */
@Composable
internal fun SearchField(query: String, onQuery: (String) -> Unit, placeholder: String, tag: String, modifier: Modifier = Modifier) {
    val clear = stringResource(R.string.action_clear)
    SheetField(
        label = null,
        value = query,
        onChange = onQuery,
        tag = tag,
        ime = ImeAction.Search,
        modifier = modifier,
        inset = 0.dp,
        placeholder = placeholder,
        description = placeholder,
        leading = LucidePaths.Search,
        outlined = true,
        trailing = if (query.isEmpty()) null else ({
            Box(
                Modifier.size(ControlsTouch.control).tap { onQuery("") }.testTag("$tag-clear").semantics { contentDescription = clear },
                contentAlignment = Alignment.Center,
            ) { Ico(LucidePaths.X, LocalColors.current.mutedForeground, 16.dp) }
        }),
    )
}

/** A sheet's button, across the sheet with its margins: as wide as the groups over it. */
@Composable
private fun sheetButton(): Modifier = Modifier.padding(horizontal = if (LocalSheetLook.current?.joined == true) 12.dp else 16.dp, vertical = 8.dp).fillMaxWidth()

private fun buttonHeight(small: Boolean): Dp = if (small) ControlsTouch.controlXs else 48.dp

private fun buttonInset(small: Boolean): Dp = if (small) 10.dp else 16.dp

private fun buttonType(small: Boolean): TextStyle = if (small) Type.xs.copy(fontWeight = FontWeights.fontSemibold) else Type.rowSemibold

/**
 * The main button, one look on every page and sheet. Across the sheet; [modifier] places it elsewhere (beside a field,
 * in a page with its own margins). [small]: the web's xs button, at the end of a row or in a notice.
 */
@Composable
internal fun PrimaryButton(
    text: String,
    tag: String,
    enabled: Boolean = true,
    destructive: Boolean = false,
    modifier: Modifier = sheetButton(),
    small: Boolean = false,
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    val fill = if (destructive) c.destructive else c.primary
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier
            .heightIn(min = buttonHeight(small))
            .testTag(tag)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = buttonShape,
        fill = fill,
        pressed = Ok.mix(Color.Black, fill, 0.12f),
        ripples = c.onPrimary,
    ) {
        Txt(text, buttonType(small), c.onPrimary, Modifier.padding(horizontal = buttonInset(small), vertical = 6.dp), maxLines = 2, align = wrappedAlign())
    }
}

/** The button beside or under a [PrimaryButton] (Cancel, the other way): its size and corners on a quiet grey fill, its words in the foreground. */
@Composable
internal fun SecondaryButton(
    text: String,
    tag: String,
    enabled: Boolean = true,
    modifier: Modifier = sheetButton(),
    /** Up to this many lines for long words (a big font, German), centred; else one, cut. */
    lines: Int = 1,
    destructive: Boolean = false,
    /** The size of a small [PrimaryButton]. */
    small: Boolean = false,
    /** On a tinted card (red, blue), where the grey fill would look dirty: lighter than the card in both themes. */
    onTint: Boolean = false,
    /** The room beside its words: less where several share a row. */
    inset: Dp = buttonInset(small),
    onClick: () -> Unit,
) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier
            .heightIn(min = buttonHeight(small))
            .testTag(tag)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = buttonShape,
        fill = if (onTint && !c.dark) c.background else c.fillQuiet,
    ) {
        Txt(text, buttonType(small), if (destructive) c.destructive else c.foreground, Modifier.padding(horizontal = inset, vertical = if (lines > 1) 8.dp else 0.dp), maxLines = lines, align = TextAlign.Center)
    }
}

/** Words to tap under a sheet's buttons or field (Cancel, Back, "Forgot password?"): quiet, but as tall as any control. */
@Composable
internal fun TextAction(
    text: String,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    style: TextStyle = Type.row,
    color: Color = LocalColors.current.mutedForeground,
    /** Its room at the sides, part of what's tapped (0: inside a line of text). */
    inset: Dp = 12.dp,
    onClick: () -> Unit,
) {
    Box(
        modifier.heightIn(min = ControlsTouch.control).tap(enabled = enabled, onClick = onClick).testTag(tag).padding(horizontal = inset),
        contentAlignment = Alignment.Center,
    ) { Txt(text, style, color, maxLines = 2, align = TextAlign.Center) }
}
