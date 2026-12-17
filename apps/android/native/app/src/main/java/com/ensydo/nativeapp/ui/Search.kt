package com.ensydo.nativeapp.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.lucide.Search
import com.ensydo.nativeapp.ui.lucide.X
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The Search card the pill grows into: a field (tapping it lifts the real one with the keyboard).
 * Recent tasks and lists need the core's search, which the native app doesn't have yet.
 */
@Composable
fun SearchCard(
    ui: Chrome,
    onLift: () -> Unit,
) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(c.fillQuiet, RoundedCornerShape(EnsydoTokens.radius.item))
                .tap(onClick = onLift)
                .testTag("search-field")
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Search, c.mutedForeground, 18.dp)
            Spacer(Modifier.width(10.dp))
            Txt("Search tasks", Type.input, c.mutedForeground)
        }
        Txt(NOT_YET, Type.body, c.mutedForeground, Modifier.padding(start = 12.dp, top = 14.dp, bottom = 8.dp))
    }
}

/**
 * The lifted search: the field floats just above the keyboard (the bar is gone), results (when the
 * native app has them) stack above it in a card. Back, a tap outside or picking a result closes it.
 */
@Composable
fun FloatSearch(
    onClose: () -> Unit,
) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    val lift = remember { Animatable(0f) }
    var closing by remember { mutableStateOf(false) }

    fun close(then: () -> Unit = {}) {
        if (closing) return
        closing = true
        focusManager.clearFocus()
        scope.launch {
            lift.animateTo(0f, tween(EnsydoTokens.duration.close, easing = Ease.In))
            onClose()
            then()
        }
    }

    LaunchedEffect(Unit) {
        focus.requestFocus()
        lift.animateTo(1f, tween(EnsydoTokens.duration.enter, easing = Ease.Sheet))
    }
    BackHandler { close() }

    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = lift.value }
                .background(c.barScrim)
                .tap(role = null) { close() },
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 12.dp, end = 12.dp, bottom = 8.dp)
                .graphicsLayer {
                    alpha = lift.value
                    translationY = (1f - lift.value) * 80.dp.toPx()
                },
        ) {
            if (query.isNotBlank()) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .drawShadowBehind(c, 22.dp)
                        .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.popover))
                        .padding(6.dp),
                ) {
                    // Search results need the core's search view, which isn't in the native app yet.
                    Txt(NOT_YET, Type.body, c.mutedForeground, Modifier.padding(12.dp).testTag("search-not-yet"))
                }
                Spacer(Modifier.height(8.dp))
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .drawShadowBehind(c, 26.dp)
                    .background(c.popover, RoundedCornerShape(EnsydoTokens.radius.island))
                    .padding(start = 16.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Ico(LucidePaths.Search, c.mutedForeground, 20.dp)
                Spacer(Modifier.width(10.dp))
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = Type.input.copy(color = c.foreground),
                    cursorBrush = SolidColor(c.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focusManager.clearFocus() }),
                    modifier = Modifier.weight(1f).focusRequester(focus).testTag("search-input"),
                    decorationBox = { inner ->
                        Box {
                            if (query.isEmpty()) Txt("Search tasks", Type.input, c.mutedForeground)
                            inner()
                        }
                    },
                )
                PressBox(onClick = { close() }, modifier = Modifier.size(40.dp).testTag("search-close"), shape = CircleShape) {
                    Ico(LucidePaths.X, c.mutedForeground, 20.dp)
                }
            }
        }
    }
}
