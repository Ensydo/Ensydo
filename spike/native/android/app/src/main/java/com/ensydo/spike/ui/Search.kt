package com.ensydo.spike.ui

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
import com.ensydo.spike.Place
import com.ensydo.spike.UiState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.ensydo_core.TaskView

/**
 * The Search card the pill grows into: a field (tapping it lifts the real one with the keyboard),
 * then Recent tasks and Recent lists, 38 dp rows a sliding finger can pick.
 */
@Composable
fun SearchCard(
    state: UiState,
    ui: Chrome,
    onLift: () -> Unit,
    onOpenTask: (TaskView) -> Unit,
    onOpenPlace: (Place) -> Unit,
) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(c.fillQuiet, RoundedCornerShape(14.dp))
                .tap(onClick = onLift)
                .testTag("search-field")
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ico(LucidePaths.Search, c.mutedForeground, 18.dp)
            Spacer(Modifier.width(10.dp))
            Txt("Search tasks", Type.input, c.mutedForeground)
        }
        if (state.recentTasks.isNotEmpty()) {
            Heading("Recent tasks")
            state.recentTasks.forEach { t ->
                PickRow(ui, "task:${t.id}", t.title, LucidePaths.Square, c.mutedForeground) { onOpenTask(t) }
            }
        }
        val places = state.recentPlaces.ifEmpty { listOf(Place.Inbox, Place.Today) }
        Heading("Recent lists")
        places.forEach { p ->
            val (key, name, icon, tint) = placeLook(state, p)
            PickRow(ui, key, name, icon, tint) { onOpenPlace(p) }
        }
    }
}

private data class PlaceLook(val key: String, val name: String, val icon: List<String>, val tint: Color)

@Composable
private fun placeLook(state: UiState, p: Place): PlaceLook {
    val c = LocalColors.current
    return when (p) {
        Place.Inbox -> PlaceLook("place:inbox", "Inbox", LucidePaths.Inbox, c.info)
        Place.Today -> PlaceLook("place:today", "Today", LucidePaths.CalendarCheck, c.sky)
        Place.Upcoming -> PlaceLook("place:upcoming", "Upcoming", LucidePaths.CalendarRange, c.red500)
        Place.Routines -> PlaceLook("place:routines", "Routines", LucidePaths.Repeat, c.foreground)
        is Place.Lst -> {
            val l = state.list(p.id)
            val color = l?.color
            PlaceLook("list:${p.id}", l?.name ?: "List", LucidePaths.List, if (color == null) c.foreground else c.tint(color))
        }
    }
}

@Composable
private fun Heading(text: String) {
    Txt(text, Type.label, LocalColors.current.mutedForeground, Modifier.padding(start = 12.dp, top = 14.dp, bottom = 4.dp))
}

@Composable
private fun PickRow(ui: Chrome, key: String, name: String, icon: List<String>, tint: Color, onClick: () -> Unit) {
    val c = LocalColors.current
    val lit = ui.picks.lit == key
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().height(38.dp).pickable(ui.picks, key),
        shape = RoundedCornerShape(12.dp),
        fill = if (lit) c.foreground else Color.Transparent,
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Ico(icon, if (lit) c.background else tint, 18.dp)
            Spacer(Modifier.width(12.dp))
            Txt(name, Type.row, if (lit) c.background else c.foreground)
        }
    }
}

/**
 * The lifted search: the field floats just above the keyboard (the bar is gone), results from the
 * core's search stack above it in a card. Back, a tap outside or picking a result closes it.
 */
@Composable
fun FloatSearch(
    search: suspend (String) -> List<TaskView>,
    listName: (String?) -> String?,
    onOpenTask: (TaskView) -> Unit,
    onClose: () -> Unit,
) {
    val c = LocalColors.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<TaskView>>(emptyList()) }
    val lift = remember { Animatable(0f) }
    var closing by remember { mutableStateOf(false) }

    fun close(then: () -> Unit = {}) {
        if (closing) return
        closing = true
        focusManager.clearFocus()
        scope.launch {
            lift.animateTo(0f, tween(220, easing = Ease.In))
            onClose()
            then()
        }
    }

    LaunchedEffect(Unit) {
        focus.requestFocus()
        lift.animateTo(1f, tween(300, easing = Ease.Sheet))
    }
    LaunchedEffect(query) {
        if (query.isBlank()) {
            results = emptyList()
        } else {
            delay(120)
            results = search(query.trim())
        }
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
            if (results.isNotEmpty() || query.isNotBlank()) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 420.dp)
                        .drawShadowBehind(c, 22.dp)
                        .background(c.popover, RoundedCornerShape(22.dp))
                        .padding(6.dp),
                ) {
                    if (results.isEmpty()) {
                        Txt("No tasks match", Type.body, c.mutedForeground, Modifier.padding(12.dp))
                    } else {
                        LazyColumn(Modifier.testTag("search-results")) {
                            items(results, key = { it.id }) { t ->
                                PressBox(
                                    onClick = { close { onOpenTask(t) } },
                                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                    shape = RoundedCornerShape(14.dp),
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        TaskBox(filled = t.done, priority = t.priority.toInt())
                                        Spacer(Modifier.width(12.dp))
                                        Column(Modifier.weight(1f)) {
                                            Txt(t.title, Type.rowTitle, c.foreground)
                                            listName(t.listId)?.let { Txt(it, Type.rowMeta, c.rowMeta) }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .drawShadowBehind(c, 26.dp)
                    .background(c.popover, RoundedCornerShape(26.dp))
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
                PressBox(onClick = { close() }, modifier = Modifier.size(40.dp).testTag("search-close"), shape = RoundedCornerShape(20.dp)) {
                    Ico(LucidePaths.X, c.mutedForeground, 20.dp)
                }
            }
        }
    }
}
