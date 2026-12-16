@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

package com.ensydo.m3showcase

// "Styled stock": the same M3 components as Showcase.kt, styled only through public APIs (theme,
// *Defaults, parameters, slots, modifiers) with the web's tokens (nativeapp.ui.tokens, generated from the web CSS).

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.outlined.Label
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DockedSearchBar
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.FloatingActionButtonDefaults
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.Shapes
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TimeInput
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.ui.tokens.DarkColors
import com.ensydo.nativeapp.ui.tokens.EnsydoColors
import com.ensydo.nativeapp.ui.tokens.LightColors
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.TextSizes

// ---------- Theme from the web's CSS variables ----------

val LocalWeb = staticCompositionLocalOf { LightColors }
private val web: EnsydoColors @Composable get() = LocalWeb.current

private fun webScheme(dark: Boolean): ColorScheme {
    val w = if (dark) DarkColors else LightColors
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = w.primary, onPrimary = w.primaryForeground,
        primaryContainer = w.primary, onPrimaryContainer = w.primaryForeground, inversePrimary = w.primaryText,
        secondary = w.foreground, onSecondary = w.background,
        secondaryContainer = w.sidebarAccent, onSecondaryContainer = w.foreground,
        tertiary = w.primary, onTertiary = w.primaryForeground,
        tertiaryContainer = w.primary, onTertiaryContainer = w.primaryForeground,
        background = w.background, onBackground = w.foreground,
        surface = w.background, onSurface = w.foreground,
        surfaceVariant = w.muted, onSurfaceVariant = w.mutedForeground, surfaceTint = Color.Transparent,
        inverseSurface = w.foreground, inverseOnSurface = w.background,
        error = w.destructive, onError = Color.White, errorContainer = w.destructiveSoft, onErrorContainer = w.destructive,
        outline = w.input, outlineVariant = w.border, scrim = w.scrim,
        surfaceBright = w.card, surfaceDim = w.muted,
        surfaceContainerLowest = w.background, surfaceContainerLow = w.card, surfaceContainer = w.card,
        surfaceContainerHigh = w.popover, surfaceContainerHighest = w.muted,
    )
}

private val SInter = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal), Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold), Font(R.font.inter_bold, FontWeight.Bold),
)

private fun ts(size: androidx.compose.ui.unit.TextUnit, weight: FontWeight = FontWeight.Normal, lh: androidx.compose.ui.unit.TextUnit = androidx.compose.ui.unit.TextUnit.Unspecified) =
    TextStyle(fontFamily = SInter, fontSize = size, fontWeight = weight, lineHeight = lh, letterSpacing = 0.sp)

private val webType = Typography(
    displayLarge = ts(36.sp, FontWeight.Bold), displayMedium = ts(32.sp, FontWeight.Bold), displaySmall = ts(30.sp, FontWeight.Bold),
    headlineLarge = ts(30.sp, FontWeight.Bold, 36.sp), headlineMedium = ts(TextSizes.text2xl, FontWeight.Bold, 32.sp),
    headlineSmall = ts(TextSizes.textXl, FontWeight.SemiBold, 28.sp),
    titleLarge = ts(TextSizes.textXl, FontWeight.Bold, 28.sp), titleMedium = ts(TextSizes.textBase, FontWeight.SemiBold, 24.sp),
    titleSmall = ts(TextSizes.textSm, FontWeight.SemiBold, 20.sp),
    bodyLarge = ts(TextSizes.textRow, lh = 22.sp), bodyMedium = ts(TextSizes.textSm, lh = 20.sp), bodySmall = ts(TextSizes.textRowMeta, lh = 16.sp),
    labelLarge = ts(TextSizes.textSm, FontWeight.Medium, 20.sp), labelMedium = ts(TextSizes.textXs, FontWeight.Medium, 16.sp),
    labelSmall = ts(TextSizes.textMicro, FontWeight.Medium, 14.sp),
)

private val webShapes = Shapes(
    extraSmall = RoundedCornerShape(Radii.radiusSm), small = RoundedCornerShape(Radii.radiusMd),
    medium = RoundedCornerShape(Radii.radiusControl), large = RoundedCornerShape(Radii.radiusSheet),
    extraLarge = RoundedCornerShape(Radii.radiusCard),
)

@Composable
fun StyledTheme(dark: Boolean, content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = webScheme(dark), typography = webType, shapes = webShapes) {
        CompositionLocalProvider(
            LocalWeb provides (if (dark) DarkColors else LightColors),
            // The web's touch control size is 44 (control) / 36 (control-sm); M3 defaults to 48.
            LocalMinimumInteractiveComponentSize provides 36.dp,
            content = content,
        )
    }

// ---------- 1. List ----------

private val tagColors = mapOf("work" to Color(0xFFF97316), "infra" to Color(0xFF3B82F6), "finance" to Color(0xFF22C55E), "marketing" to Color(0xFFA855F7))

@Composable
private fun prioColor(p: Prio) = when (p) {
    Prio.High -> web.destructive
    Prio.Medium -> Color(0xFFF59E0B)
    Prio.Low -> web.info
    Prio.None -> web.mutedForeground.copy(alpha = 0.6f)
}

@Composable
fun SRow(t: Task, modifier: Modifier = Modifier, container: Color = web.background) {
    val meta = MaterialTheme.typography.bodySmall
    ListItem(
        modifier = modifier,
        colors = ListItemDefaults.colors(containerColor = container, headlineColor = web.foreground, supportingColor = web.mutedForeground),
        leadingContent = {
            Checkbox(checked = t.done, onCheckedChange = {}, colors = CheckboxDefaults.colors(
                uncheckedColor = prioColor(t.prio), checkedColor = web.mutedForeground, checkmarkColor = web.background))
        },
        headlineContent = {
            Text(t.title, color = if (t.done) web.mutedForeground else web.foreground, textDecoration = if (t.done) TextDecoration.LineThrough else null)
        },
        supportingContent = if (t.date == null && t.tags.isEmpty()) null else {
            {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (t.date != null) {
                        val c = when { t.overdue -> web.destructive; t.date.startsWith("Today") -> web.today; else -> web.mutedForeground }
                        Icon(if (t.repeat) Icons.Outlined.Repeat else Icons.Outlined.CalendarToday, null, Modifier.size(12.dp), tint = c)
                        Text(t.date, color = c, style = meta)
                    }
                    if (t.subtasks != null) Text("✓ ${t.subtasks}", style = meta)
                    t.tags.forEach {
                        Icon(Icons.Filled.Circle, null, Modifier.size(6.dp), tint = tagColors[it] ?: web.mutedForeground)
                        Text(it, style = meta)
                    }
                }
            }
        },
    )
}

@Composable
fun SSectionHeader(name: String, count: Int) {
    Row(Modifier.padding(start = 16.dp, end = 8.dp, top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(name, style = MaterialTheme.typography.titleMedium, color = web.primaryText)
        Text(" $count", style = MaterialTheme.typography.labelSmall, color = web.mutedForeground)
        HorizontalDivider(Modifier.weight(1f).padding(horizontal = 8.dp), color = web.border)
        Text("···", color = web.mutedForeground)
    }
}

@Composable
fun SFilterBar() {
    val colors = FilterChipDefaults.filterChipColors(containerColor = Color.Transparent, labelColor = web.mutedForeground,
        iconColor = web.mutedForeground, selectedContainerColor = web.accent, selectedLabelColor = web.foreground)
    Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        FilterChip(false, {}, { Text("Completed  2") }, leadingIcon = { Icon(Icons.Outlined.TaskAlt, null, Modifier.size(14.dp)) },
            colors = colors, border = null, modifier = Modifier.height(28.dp))
        FilterChip(false, {}, { Text("Tags") }, leadingIcon = { Icon(Icons.Outlined.Label, null, Modifier.size(14.dp)) },
            trailingIcon = { Icon(Icons.Outlined.ArrowDropDown, null, Modifier.size(16.dp)) },
            colors = colors, border = null, modifier = Modifier.height(28.dp))
    }
}

@Composable
fun SListScreen(
    bottomBar: @Composable () -> Unit = {}, fab: @Composable () -> Unit = {}, snackbar: @Composable () -> Unit = {},
    menu: @Composable () -> Unit = {}, swipeRow: (@Composable (Task) -> Unit)? = null,
) {
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        containerColor = web.background,
        topBar = {
            LargeTopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Outlined.List, null, tint = web.inbox, modifier = Modifier.padding(end = 8.dp))
                        Text("Work")
                    }
                },
                actions = {
                    IconButton({}) { Icon(Icons.Outlined.Tune, "View options", Modifier.size(20.dp)) }
                    Box { IconButton({}) { Icon(Icons.Filled.MoreVert, "List menu", Modifier.size(20.dp)) }; menu() }
                },
                collapsedHeight = 52.dp, expandedHeight = 96.dp,
                colors = TopAppBarDefaults.topAppBarColors(containerColor = web.background, scrolledContainerColor = web.background),
                scrollBehavior = scroll,
            )
        },
        bottomBar = bottomBar, floatingActionButton = fab, snackbarHost = snackbar,
    ) { pad ->
        LazyColumn(contentPadding = pad, modifier = Modifier.fillMaxSize().testTag("list")) {
            item { SFilterBar() }
            work.forEach { s ->
                item { SSectionHeader(s.name, s.tasks.size) }
                items(s.tasks) { t -> if (swipeRow != null && t.title.startsWith("Reply")) swipeRow(t) else SRow(t) }
            }
            item { Spacer(Modifier.height(120.dp)) }
        }
    }
}

// ---------- 2. Swipe ----------

@Composable
fun SSwipeRow(t: Task) {
    val state = rememberSwipeToDismissBoxState()
    SwipeToDismissBox(state = state, modifier = Modifier.testTag("swipe"), backgroundContent = {
        val right = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
        val left = state.dismissDirection == SwipeToDismissBoxValue.EndToStart
        Box(Modifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 2.dp)
            .background(if (right) web.success else if (left) web.primary else Color.Transparent, RoundedCornerShape(Radii.radiusSurface))
            .padding(horizontal = 16.dp), contentAlignment = if (right) Alignment.CenterStart else Alignment.CenterEnd) {
            if (right || left) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (left) Icon(Icons.Outlined.CheckBox, null, tint = Color.White, modifier = Modifier.size(18.dp))
                Text(if (right) "Mark as done" else "Select", color = Color.White, style = MaterialTheme.typography.labelLarge)
            }
        }
    }) {
        // The moving row as a card (the web's look while dragging): a shape and shadow on the content slot.
        SRow(t, Modifier.padding(horizontal = 8.dp).shadow(2.dp, RoundedCornerShape(Radii.radiusSurface)), container = web.card)
    }
}

// ---------- 4. Nav: NavigationBar as a pill; 7. floating toolbars ----------

private val sPill = listOf(
    "Inbox" to Icons.Outlined.Inbox, "Today" to Icons.Outlined.EventAvailable, "Search" to Icons.Outlined.Search,
    "Routines" to Icons.Outlined.Repeat, "Browse" to Icons.Filled.Menu,
)

@Composable
private fun PillIcon(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector) =
    if (label == "Browse") BadgedBox(badge = { Badge(containerColor = web.primary) { Text("1") } }) { Icon(icon, label) } else Icon(icon, label)

@Composable
fun SNavBar() {
    NavigationBar(
        modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp).shadow(8.dp, RoundedCornerShape(50)).border(1.dp, web.border, RoundedCornerShape(50)),
        containerColor = web.card, tonalElevation = 0.dp, windowInsets = androidx.compose.foundation.layout.WindowInsets(0),
    ) {
        sPill.forEachIndexed { i, (label, icon) ->
            NavigationBarItem(selected = i == 0, onClick = {}, icon = { PillIcon(label, icon) }, label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                colors = NavigationBarItemDefaults.colors(indicatorColor = Color.Transparent, selectedIconColor = web.primaryText,
                    selectedTextColor = web.primaryText, unselectedIconColor = web.foreground, unselectedTextColor = web.foreground))
        }
    }
}

@Composable
fun SNavScreen() = SListScreen(bottomBar = { SNavBar() }, fab = { SFab() })

@Composable
fun SFab() = FloatingActionButton({}, shape = CircleShape, containerColor = web.primary, contentColor = web.primaryForeground,
    elevation = FloatingActionButtonDefaults.elevation(4.dp)) { Icon(Icons.Filled.Add, "New task") }

@Composable
private fun androidx.compose.foundation.layout.RowScope.ToolbarItems() = sPill.forEachIndexed { i, (label, icon) ->
    IconButton({}, colors = IconButtonDefaults.iconButtonColors(contentColor = if (i == 0) web.primaryText else web.foreground)) { PillIcon(label, icon) }
}

@Composable
fun SToolbarScreen(withFab: Boolean) {
    Box(Modifier.fillMaxSize()) {
        SListScreen(fab = { if (!withFab) Box(Modifier.padding(bottom = 64.dp)) { SFab() } })
        Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp)) {
            val colors = FloatingToolbarDefaults.standardFloatingToolbarColors(
                toolbarContainerColor = web.card, toolbarContentColor = web.foreground,
                fabContainerColor = web.primary, fabContentColor = web.primaryForeground)
            if (withFab) {
                HorizontalFloatingToolbar(expanded = true, colors = colors, expandedShadowElevation = 8.dp, modifier = Modifier.border(1.dp, web.border, CircleShape),
                    floatingActionButton = {
                        FloatingToolbarDefaults.StandardFloatingActionButton({}, containerColor = web.primary, contentColor = web.primaryForeground,
                            shape = CircleShape) { Icon(Icons.Filled.Add, "New task") }
                    }) { ToolbarItems() }
            } else {
                HorizontalFloatingToolbar(expanded = true, colors = colors, expandedShadowElevation = 8.dp, modifier = Modifier.border(1.dp, web.border, CircleShape)) { ToolbarItems() }
            }
        }
    }
}

// ---------- 5. Pickers ----------

@Composable
private fun SHandle() = Box(Modifier.padding(top = 8.dp, bottom = 4.dp).size(36.dp, 4.dp).background(web.border, CircleShape))

@Composable
private fun SSheet(content: @Composable () -> Unit) = ModalBottomSheet(
    onDismissRequest = {}, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = web.card, shape = RoundedCornerShape(topStart = Radii.radiusCard, topEnd = Radii.radiusCard),
    tonalElevation = 0.dp, dragHandle = { SHandle() },
) { content() }

@Composable
fun SDateScreen() {
    SListScreen()
    SSheet {
        DatePicker(
            rememberDatePickerState(initialSelectedDateMillis = FIXED_DAY + 2 * 86_400_000L, initialDisplayedMonthMillis = FIXED_DAY),
            title = null, headline = null, showModeToggle = false,
            colors = DatePickerDefaults.colors(containerColor = web.card, selectedDayContainerColor = web.state,
                selectedDayContentColor = web.stateForeground, todayDateBorderColor = web.today, todayContentColor = web.today,
                dayContentColor = web.foreground, weekdayContentColor = web.mutedForeground),
        )
        Row(Modifier.padding(16.dp).fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            FilledIconButton({}, colors = IconButtonDefaults.filledIconButtonColors(containerColor = web.primary)) { Icon(Icons.Filled.Check, "Done") }
        }
    }
}

@Composable
fun STimeScreen() {
    SListScreen()
    SSheet {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Text("Start time", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 12.dp))
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("09:00", "12:00", "15:00", "18:00", "20:00").forEach {
                    FilterChip(it == "15:00", {}, { Text(it) }, border = null, colors = FilterChipDefaults.filterChipColors(
                        containerColor = web.muted, selectedContainerColor = web.state, selectedLabelColor = web.stateForeground))
                }
            }
            TimeInput(rememberTimePickerState(15, 0, is24Hour = true), colors = TimePickerDefaults.colors(
                timeSelectorSelectedContainerColor = web.selection, timeSelectorSelectedContentColor = web.foreground,
                timeSelectorUnselectedContainerColor = web.muted, timeSelectorUnselectedContentColor = web.foreground))
        }
    }
}

@Composable
fun SMenuScreen() = SListScreen(menu = {
    DropdownMenu(expanded = true, onDismissRequest = {}, shape = RoundedCornerShape(Radii.radiusSurface), containerColor = web.popover,
        tonalElevation = 0.dp, shadowElevation = 12.dp) {
        @Composable fun item(label: String, detail: String?, icon: androidx.compose.ui.graphics.vector.ImageVector, danger: Boolean = false) =
            DropdownMenuItem(
                text = {
                    Column {
                        Text(label, style = MaterialTheme.typography.bodyMedium, color = if (danger) web.destructive else web.foreground)
                        if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = web.mutedForeground)
                    }
                },
                onClick = {}, leadingIcon = { Icon(icon, null, Modifier.size(18.dp)) },
                colors = MenuDefaults.itemColors(leadingIconColor = if (danger) web.destructive else web.mutedForeground),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp),
            )
        item("Add", "Task, section, note", Icons.Filled.Add)
        item("Add description", null, Icons.Outlined.Notes)
        item("Edit", "Name, icon, colour", Icons.Outlined.Edit)
        item("Copy & export", "Markdown, CSV", Icons.Outlined.ContentCopy)
        item("Copy link", null, Icons.Outlined.Link)
        item("Share", "Invite people", Icons.Outlined.Share)
        item("Move to area", null, Icons.Outlined.DriveFileMove)
        HorizontalDivider(color = web.border)
        item("Archive", null, Icons.Outlined.Archive)
        item("Delete", null, Icons.Outlined.Delete, danger = true)
    }
})

@Composable
fun SListOptionsScreen() {
    SListScreen()
    SSheet {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            val seg = SegmentedButtonDefaults.colors(activeContainerColor = web.segmentOn, activeContentColor = web.foreground,
                inactiveContainerColor = web.muted, inactiveContentColor = web.mutedForeground, activeBorderColor = web.border, inactiveBorderColor = web.muted)
            @Composable fun segs(title: String, opts: List<String>) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = web.mutedForeground, modifier = Modifier.padding(top = 12.dp, bottom = 6.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    opts.forEachIndexed { i, l ->
                        SegmentedButton(i == 0, {}, SegmentedButtonDefaults.itemShape(i, opts.size, RoundedCornerShape(Radii.radiusControl)),
                            colors = seg, icon = {}, modifier = Modifier.height(36.dp)) { Text(l) }
                    }
                }
            }
            segs("Layout", listOf("List", "Board", "Notebook"))
            segs("Tasks open", listOf("Inline", "Sheet"))
            val li = ListItemDefaults.colors(containerColor = Color.Transparent)
            ListItem(headlineContent = { Text("Sort") }, trailingContent = { Text("Manual ▾", color = web.mutedForeground) }, colors = li)
            ListItem(headlineContent = { Text("Group") }, trailingContent = { Text("Sections ▾", color = web.mutedForeground) }, colors = li)
            ListItem(headlineContent = { Text("Show completed") }, colors = li, trailingContent = {
                Switch(true, {}, colors = SwitchDefaults.colors(checkedTrackColor = web.primary, checkedThumbColor = Color.White, checkedBorderColor = Color.Transparent))
            })
        }
    }
}

// ---------- 6. Search, snackbar, quick add, FAB ----------

@Composable
fun SSearchScreen() {
    Box(Modifier.fillMaxSize()) {
        SListScreen()
        Box(Modifier.fillMaxSize().background(web.scrim))
        DockedSearchBar(
            inputField = {
                SearchBarDefaults.InputField(query = "re", onQueryChange = {}, onSearch = {}, expanded = true, onExpandedChange = {},
                    placeholder = { Text("Search") }, leadingIcon = { Icon(Icons.Outlined.Search, null, Modifier.size(18.dp)) },
                    colors = SearchBarDefaults.inputFieldColors(focusedContainerColor = web.muted, unfocusedContainerColor = web.muted))
            },
            expanded = true, onExpandedChange = {},
            modifier = Modifier.align(Alignment.BottomCenter).padding(12.dp),
            shape = RoundedCornerShape(Radii.radiusCard), shadowElevation = 12.dp, tonalElevation = 0.dp,
            colors = SearchBarDefaults.colors(containerColor = web.popover, dividerColor = web.border),
        ) {
            val li = ListItemDefaults.colors(containerColor = Color.Transparent)
            @Composable fun hl(s: String) = Text(buildAnnotatedString {
                val i = s.indexOf("re", ignoreCase = true)
                append(s.substring(0, i)); withStyle(SpanStyle(background = web.highlight)) { append(s.substring(i, i + 2)) }; append(s.substring(i + 2))
            })
            Text("Lists", style = MaterialTheme.typography.labelMedium, color = web.mutedForeground, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
            ListItem(headlineContent = { hl("In review") }, leadingContent = { Icon(Icons.AutoMirrored.Outlined.List, null, tint = web.inbox) },
                trailingContent = { Text("Work", color = web.mutedForeground, style = MaterialTheme.typography.bodySmall) }, colors = li)
            Text("Tasks", style = MaterialTheme.typography.labelMedium, color = web.mutedForeground, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
            allTasks.filter { it.title.contains("re", true) }.forEach { t ->
                ListItem(headlineContent = { hl(t.title) }, leadingContent = { Checkbox(t.done, {}, colors = CheckboxDefaults.colors(uncheckedColor = prioColor(t.prio))) },
                    trailingContent = { Text("Work", color = web.mutedForeground, style = MaterialTheme.typography.bodySmall) }, colors = li)
            }
        }
    }
}

@Composable
fun SSnackbarScreen() = SListScreen(bottomBar = { SNavBar() }, fab = { SFab() }, snackbar = {
    // SnackbarHost slot with our pill: Snackbar's shape/colours, the undo as its action.
    Box(Modifier.fillMaxWidth().padding(start = 12.dp, bottom = 8.dp)) {
        Snackbar(
            modifier = Modifier.widthIn(max = 160.dp).shadow(6.dp, CircleShape).border(1.dp, web.border, CircleShape),
            shape = CircleShape, containerColor = web.popover, contentColor = web.foreground,
            action = {
                FilledTonalIconButton({}, colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = web.muted)) {
                    Icon(Icons.AutoMirrored.Outlined.Undo, "Undo", Modifier.size(18.dp))
                }
            },
        ) { Text("Done", style = MaterialTheme.typography.labelLarge) }
    }
})

@Composable
fun SQuickAddScreen() {
    SListScreen(bottomBar = { SNavBar() })
    SSheet {
        Column(Modifier.padding(horizontal = 8.dp).padding(bottom = 12.dp)) {
            val tf = TextFieldDefaults.colors(focusedContainerColor = Color.Transparent, unfocusedContainerColor = Color.Transparent,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent)
            TextField("Call the dentist tomorrow 9am", {}, Modifier.fillMaxWidth(), colors = tf, textStyle = MaterialTheme.typography.titleMedium)
            TextField("", {}, Modifier.fillMaxWidth(), colors = tf, placeholder = { Text("Add a note") })
            HorizontalDivider(color = web.border)
            Row(Modifier.padding(top = 8.dp, start = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val chip = FilterChipDefaults.filterChipColors(containerColor = web.muted, labelColor = web.foreground)
                FilterChip(false, {}, { Text("Work / Backlog") }, colors = chip, border = null, modifier = Modifier.height(32.dp))
                FilterChip(false, {}, { Text("Tomorrow 09:00", color = web.today) }, colors = chip, border = null, modifier = Modifier.height(32.dp),
                    leadingIcon = { Icon(Icons.Outlined.CalendarToday, null, Modifier.size(14.dp), tint = web.today) })
                Spacer(Modifier.weight(1f))
                FilledIconButton({}, shape = CircleShape, colors = IconButtonDefaults.filledIconButtonColors(containerColor = web.primary)) {
                    Icon(Icons.Filled.Check, "Add")
                }
            }
        }
    }
}

@Composable
fun SFabScreen() = SNavScreen()
