package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
internal fun SheetTitle(text: String) {
    Txt(
        text,
        Type.sheetTitle,
        LocalColors.current.foreground,
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 2.dp, bottom = 8.dp).semantics { heading() },
        align = TextAlign.Center,
    )
}

@Composable
internal fun SheetField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    tag: String,
    /** What it holds, for the system's autofill (a password manager): it fills and saves it. */
    kind: ContentType? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    ime: ImeAction = ImeAction.Next,
    secret: Boolean = false,
    /** Capital letters on the keyboard (a word typed to confirm). */
    capitals: Boolean = false,
    modifier: Modifier = Modifier,
    /** The keyboard's Done; null: the default (the keyboard closes). */
    onDone: (() -> Unit)? = null,
    /** Its side margin: 0 in a sheet whose page already has one (the routine editor). */
    inset: Dp = 16.dp,
    /** Shown greyed while it's empty. */
    placeholder: String? = null,
) {
    val c = LocalColors.current
    Box(modifier.padding(horizontal = inset, vertical = 5.dp)) {
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = Type.input.copy(color = c.foreground),
            cursorBrush = SolidColor(c.primary),
            keyboardOptions = KeyboardOptions(
                keyboardType = keyboard,
                imeAction = ime,
                capitalization = if (capitals) KeyboardCapitalization.Characters else KeyboardCapitalization.None,
            ),
            keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = { onDone() }),
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier
                .fillMaxWidth()
                .testTag(tag)
                .semantics { if (kind != null) contentType = kind },
            decorationBox = { field ->
                // (The label is part of the field, so TalkBack says it with what's typed.)
                Column {
                    Txt(label, Type.label, c.mutedForeground, Modifier.padding(start = 4.dp, bottom = 4.dp))
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.control))
                            .padding(horizontal = 12.dp, vertical = 11.dp),
                    ) {
                        if (placeholder != null && value.isEmpty()) Txt(placeholder, Type.input, c.mutedForeground, maxLines = 1)
                        field()
                    }
                }
            },
        )
    }
}

@Composable
internal fun PrimaryButton(text: String, tag: String, enabled: Boolean = true, destructive: Boolean = false, onClick: () -> Unit) {
    val c = LocalColors.current
    val fill = if (destructive) c.destructive else c.primary
    PressBox(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .fillMaxWidth()
            .height(48.dp)
            .testTag(tag)
            .graphicsLayer { alpha = if (enabled) 1f else 0.5f },
        shape = RoundedCornerShape(EnsydoTokens.radius.item),
        fill = fill,
        pressed = Ok.mix(Color.Black, fill, 0.12f),
    ) {
        Txt(text, Type.rowSemibold, c.onPrimary)
    }
}
