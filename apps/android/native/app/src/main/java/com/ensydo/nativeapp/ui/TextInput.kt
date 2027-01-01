package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation

/**
 * The app's bare text field, which every field is built on: Compose's, with our cursor.
 *
 * Compose draws the cursor after the letter before it, but never past the end of the text's own
 * box. In a decoration that box is only as wide as the text, so at the end of it the cursor was
 * pushed back over the last letter (07mVP3vC). Here the text is as wide as its place.
 * (A one-line text longer than its field, which scrolls, still has it on the last letter: there
 * Compose measures the text alone.)
 */
@Composable
fun TextInput(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    textStyle: TextStyle = TextStyle.Default,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    decorationBox: @Composable (inner: @Composable () -> Unit) -> Unit = { it() },
) = BasicTextField(
    value = value,
    onValueChange = onValueChange,
    modifier = modifier,
    enabled = enabled,
    textStyle = textStyle,
    keyboardOptions = keyboardOptions,
    keyboardActions = keyboardActions,
    singleLine = singleLine,
    maxLines = maxLines,
    minLines = minLines,
    visualTransformation = visualTransformation,
    cursorBrush = SolidColor(LocalColors.current.primary),
    decorationBox = { inner -> decorationBox { Wide(inner) } },
)

/** [TextInput] with its selection. */
@Composable
fun TextInput(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    textStyle: TextStyle = TextStyle.Default,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    onTextLayout: (TextLayoutResult) -> Unit = {},
    decorationBox: @Composable (inner: @Composable () -> Unit) -> Unit = { it() },
) = BasicTextField(
    value = value,
    onValueChange = onValueChange,
    modifier = modifier,
    textStyle = textStyle,
    keyboardOptions = keyboardOptions,
    keyboardActions = keyboardActions,
    singleLine = singleLine,
    maxLines = maxLines,
    visualTransformation = visualTransformation,
    onTextLayout = onTextLayout,
    cursorBrush = SolidColor(LocalColors.current.primary),
    decorationBox = { inner -> decorationBox { Wide(inner) } },
)

@Composable
private fun Wide(inner: @Composable () -> Unit) = Box(Modifier.fillMaxWidth(), propagateMinConstraints = true) { inner() }
