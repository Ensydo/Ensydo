@file:OptIn(ExperimentalMaterial3Api::class)
@file:SuppressLint("RestrictedApi")

package com.ensydo.m3showcase

import android.annotation.SuppressLint
import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.automirrored.outlined.Sort
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Label
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Badge
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SearchBar
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.Typography
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.google.android.material.color.utilities.Hct
import com.google.android.material.color.utilities.SchemeTonalSpot

// ---------- Theme: stock M3, only the brand colour (as seed) and Inter ----------

private const val BRAND = 0xFF0275E2.toInt()

private fun schemeFromSeed(dark: Boolean): ColorScheme {
    val s = SchemeTonalSpot(Hct.fromInt(BRAND), dark, 0.0)
    fun c(argb: Int) = Color(argb)
    val base = if (dark) androidx.compose.material3.darkColorScheme() else androidx.compose.material3.lightColorScheme()
    return base.copy(
        primary = c(s.primary), onPrimary = c(s.onPrimary),
        primaryContainer = c(s.primaryContainer), onPrimaryContainer = c(s.onPrimaryContainer),
        inversePrimary = c(s.inversePrimary),
        secondary = c(s.secondary), onSecondary = c(s.onSecondary),
        secondaryContainer = c(s.secondaryContainer), onSecondaryContainer = c(s.onSecondaryContainer),
        tertiary = c(s.tertiary), onTertiary = c(s.onTertiary),
        tertiaryContainer = c(s.tertiaryContainer), onTertiaryContainer = c(s.onTertiaryContainer),
        background = c(s.background), onBackground = c(s.onBackground),
        surface = c(s.surface), onSurface = c(s.onSurface),
        surfaceVariant = c(s.surfaceVariant), onSurfaceVariant = c(s.onSurfaceVariant),
        surfaceTint = c(s.surfaceTint),
        inverseSurface = c(s.inverseSurface), inverseOnSurface = c(s.inverseOnSurface),
        error = c(s.error), onError = c(s.onError),
        errorContainer = c(s.errorContainer), onErrorContainer = c(s.onErrorContainer),
        outline = c(s.outline), outlineVariant = c(s.outlineVariant), scrim = c(s.scrim),
        surfaceBright = c(s.surfaceBright), surfaceDim = c(s.surfaceDim),
        surfaceContainer = c(s.surfaceContainer), surfaceContainerHigh = c(s.surfaceContainerHigh),
        surfaceContainerHighest = c(s.surfaceContainerHighest), surfaceContainerLow = c(s.surfaceContainerLow),
        surfaceContainerLowest = c(s.surfaceContainerLowest),
    )
}

private val Inter = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal),
    Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold),
    Font(R.font.inter_bold, FontWeight.Bold),
)

private fun Typography.withFont(f: FontFamily) = Typography(
    displayLarge.copy(fontFamily = f), displayMedium.copy(fontFamily = f), displaySmall.copy(fontFamily = f),
    headlineLarge.copy(fontFamily = f), headlineMedium.copy(fontFamily = f), headlineSmall.copy(fontFamily = f),
    titleLarge.copy(fontFamily = f), titleMedium.copy(fontFamily = f), titleSmall.copy(fontFamily = f),
    bodyLarge.copy(fontFamily = f), bodyMedium.copy(fontFamily = f), bodySmall.copy(fontFamily = f),
    labelLarge.copy(fontFamily = f), labelMedium.copy(fontFamily = f), labelSmall.copy(fontFamily = f),
)

@Composable
fun StockTheme(dark: Boolean, content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = schemeFromSeed(dark), typography = Typography().withFont(Inter), content = content)

// ---------- Demo data: the "Work" list of the web's screenshot seed ----------

enum class Prio { None, Low, Medium, High }
data class Task(
    val title: String, val date: String? = null, val tags: List<String> = emptyList(),
    val prio: Prio = Prio.None, val done: Boolean = false, val overdue: Boolean = false,
    val repeat: Boolean = false, val subtasks: String? = null,
)
data class Section(val name: String, val tasks: List<Task>)

val work = listOf(
    Section("Backlog", listOf(
        Task("Evaluate new CI runners", tags = listOf("infra")),
        Task("Write onboarding guide", tags = listOf("work"), prio = Prio.Low),
        Task("Update dependencies", tags = listOf("infra"), done = true),
    )),
    Section("This week", listOf(
        Task("Prepare Q3 roadmap review", "Today 15:00", listOf("work"), Prio.High, subtasks = "1/3"),
        Task("Reply to Maya about the API", "Today", listOf("work"), Prio.Medium),
        Task("Send invoice to Northwind", "Yesterday", listOf("finance"), overdue = true),
        Task("Weekly sync with design", "Mon 10:00", listOf("work"), repeat = true),
    )),
    Section("In review", listOf(
        Task("Security audit summary", "Tomorrow", listOf("work"), Prio.High),
        Task("Draft launch blog post", "Sat", listOf("marketing")),
    )),
)
val allTasks = work.flatMap { it.tasks }

// ---------- 1. List screen ----------

@Composable
fun PrioFlag(p: Prio) {
    val c = when (p) {
        Prio.High -> MaterialTheme.colorScheme.error
        Prio.Medium -> MaterialTheme.colorScheme.tertiary
        Prio.Low -> MaterialTheme.colorScheme.outline
        Prio.None -> return
    }
    Icon(Icons.Filled.Flag, "Priority", tint = c, modifier = Modifier.size(18.dp))
}

@Composable
fun TaskRow(t: Task, modifier: Modifier = Modifier) {
    ListItem(
        modifier = modifier,
        leadingContent = { Checkbox(checked = t.done, onCheckedChange = {}) },
        headlineContent = {
            Text(t.title, textDecoration = if (t.done) TextDecoration.LineThrough else null,
                color = if (t.done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
        },
        supportingContent = if (t.date == null && t.tags.isEmpty()) null else {
            {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (t.date != null) {
                        Icon(if (t.repeat) Icons.Outlined.Repeat else Icons.Outlined.CalendarToday, null, Modifier.size(14.dp),
                            tint = if (t.overdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(t.date, color = if (t.overdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    t.tags.forEach { AssistChip(onClick = {}, label = { Text("#$it") }) }
                }
            }
        },
        trailingContent = { PrioFlag(t.prio) },
    )
}

@Composable
fun SectionHeader(name: String, count: Int) {
    Text(
        "$name  ·  $count", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp),
    )
}

@Composable
fun FilterBar() {
    var i = 0
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("All", "Today", "#work", "High priority", "Upcoming").forEach { label ->
            val on = i++ == 0
            FilterChip(selected = on, onClick = {}, label = { Text(label) },
                leadingIcon = if (on) { { Icon(Icons.Filled.Check, null, Modifier.size(18.dp)) } } else null)
        }
    }
}

@Composable
fun ListBody(padding: PaddingValues, swipeRow: (@Composable (Task) -> Unit)? = null) {
    LazyColumn(contentPadding = padding, modifier = Modifier.fillMaxSize().testTag("list")) {
        item { FilterBar() }
        work.forEach { s ->
            item { SectionHeader(s.name, s.tasks.size) }
            items(s.tasks) { t -> if (swipeRow != null && t.title.startsWith("Reply")) swipeRow(t) else TaskRow(t) }
        }
        item { Spacer(Modifier.height(96.dp)) }
    }
}

@Composable
fun WorkTopBar(scroll: androidx.compose.material3.TopAppBarScrollBehavior?, menu: @Composable () -> Unit = {}) {
    LargeTopAppBar(
        title = { Text("Work") },
        navigationIcon = { IconButton(onClick = {}) { Icon(Icons.Filled.Menu, "Lists") } },
        actions = {
            IconButton(onClick = {}) { Icon(Icons.Outlined.Search, "Search") }
            Box { IconButton(onClick = {}) { Icon(Icons.Filled.MoreVert, "List menu") }; menu() }
        },
        scrollBehavior = scroll,
    )
}

@Composable
fun ListScreen(
    bottomBar: @Composable () -> Unit = {},
    fab: @Composable () -> Unit = {},
    snackbar: @Composable () -> Unit = {},
    menu: @Composable () -> Unit = {},
    swipeRow: (@Composable (Task) -> Unit)? = null,
) {
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = { WorkTopBar(scroll, menu) },
        bottomBar = bottomBar, floatingActionButton = fab, snackbarHost = snackbar,
    ) { ListBody(it, swipeRow) }
}

// ---------- 2. Swipe ----------

@Composable
fun SwipeRow(t: Task) {
    val state = rememberSwipeToDismissBoxState()
    SwipeToDismissBox(
        state = state,
        modifier = Modifier.testTag("swipe"),
        backgroundContent = {
            val dir = state.dismissDirection
            val (bg, icon, label, align) = when (dir) {
                SwipeToDismissBoxValue.StartToEnd -> Quad(MaterialTheme.colorScheme.primaryContainer, Icons.Filled.Check, "Done", Alignment.CenterStart)
                SwipeToDismissBoxValue.EndToStart -> Quad(MaterialTheme.colorScheme.errorContainer, Icons.Filled.Delete, "Delete", Alignment.CenterEnd)
                else -> Quad(Color.Transparent, Icons.Filled.Check, "", Alignment.Center)
            }
            Box(Modifier.fillMaxSize().background(bg).padding(horizontal = 24.dp), contentAlignment = align) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(icon, null); Text(label, style = MaterialTheme.typography.labelLarge)
                }
            }
        },
    ) { TaskRow(t) }
}
data class Quad(val a: Color, val b: ImageVector, val c: String, val d: Alignment)

// ---------- 3. Task card as ModalBottomSheet ----------

@Composable
fun TaskCardSheet(expanded: Boolean) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = expanded)
    ListScreen()
    ModalBottomSheet(onDismissRequest = {}, sheetState = state) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(false, {})
                Text("Prepare Q3 roadmap review", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                IconButton(onClick = {}) { Icon(Icons.Filled.MoreVert, "More") }
            }
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip({}, { Text("Today 15:00") }, leadingIcon = { Icon(Icons.Outlined.CalendarToday, null, Modifier.size(AssistChipDefaults.IconSize)) })
                AssistChip({}, { Text("Deadline Fri") }, leadingIcon = { Icon(Icons.Outlined.Event, null, Modifier.size(AssistChipDefaults.IconSize)) })
                AssistChip({}, { Text("High") }, leadingIcon = { Icon(Icons.Filled.Flag, null, Modifier.size(AssistChipDefaults.IconSize), tint = MaterialTheme.colorScheme.error) })
                AssistChip({}, { Text("#work") }, leadingIcon = { Icon(Icons.Outlined.Label, null, Modifier.size(AssistChipDefaults.IconSize)) })
            }
            ListItem(headlineContent = { Text("Work · This week") }, leadingContent = { Icon(Icons.AutoMirrored.Outlined.List, null) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent))
            HorizontalDivider()
            Text("Agenda for Thursday:", Modifier.padding(top = 12.dp), style = MaterialTheme.typography.bodyLarge)
            listOf("Roadmap themes" to true, "Hiring plan" to false, "Budget and risks" to false).forEach { (t, d) ->
                Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(d, {}); Text(t, textDecoration = if (d) TextDecoration.LineThrough else null) }
            }
            Text("Subtasks  1/3", Modifier.padding(top = 12.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
            listOf("Collect input from the teams" to true, "Draft the slides" to false, "Book a room" to false).forEach { (t, d) ->
                ListItem(leadingContent = { Checkbox(d, {}) }, headlineContent = { Text(t, textDecoration = if (d) TextDecoration.LineThrough else null) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent))
            }
            Text("Comments", Modifier.padding(top = 12.dp, bottom = 4.dp), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
            ListItem(overlineContent = { Text("You · 2 min ago") }, headlineContent = { Text("Slides template is in the shared drive.") },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent))
            OutlinedTextField("", {}, Modifier.fillMaxWidth().padding(bottom = 24.dp), placeholder = { Text("Add a comment") })
        }
    }
}

// ---------- 4. Navigation ----------

private val navItems = listOf(
    "Inbox" to Icons.Outlined.Inbox, "Today" to Icons.Outlined.WbSunny, "Upcoming" to Icons.Outlined.CalendarMonth,
    "Lists" to Icons.Outlined.Layers, "Search" to Icons.Outlined.Search,
)

@Composable
fun BottomNav() = NavigationBar {
    navItems.forEachIndexed { i, (label, icon) ->
        NavigationBarItem(selected = i == 3, onClick = {}, icon = { Icon(icon, null) }, label = { Text(label) })
    }
}

@Composable
fun DrawerScreen() {
    val state = rememberDrawerState(DrawerValue.Open)
    ModalNavigationDrawer(drawerState = state, drawerContent = {
        ModalDrawerSheet {
            Text("Ensydo", Modifier.padding(start = 28.dp, top = 24.dp, bottom = 12.dp), style = MaterialTheme.typography.titleLarge)
            listOf(Triple("Inbox", Icons.Outlined.Inbox, 3), Triple("Today", Icons.Outlined.WbSunny, 4),
                Triple("Upcoming", Icons.Outlined.CalendarMonth, 0), Triple("Anytime", Icons.Outlined.Layers, 0),
                Triple("Logbook", Icons.Outlined.TaskAlt, 0)).forEach { (l, ic, n) ->
                NavigationDrawerItem(label = { Text(l) }, selected = false, onClick = {}, icon = { Icon(ic, null) },
                    badge = if (n > 0) { { Text("$n") } } else null, modifier = Modifier.padding(horizontal = 12.dp))
            }
            HorizontalDivider(Modifier.padding(horizontal = 28.dp, vertical = 8.dp))
            Text("Lists", Modifier.padding(start = 28.dp, top = 8.dp, bottom = 8.dp), style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            listOf(Triple("Work", Color(0xFF0275E2), 8), Triple("Home", Color(0xFF16A34A), 4), Triple("Garden", Color(0xFF65A30D), 2),
                Triple("Trip to Lisbon", Color(0xFFEA580C), 5)).forEach { (l, c, n) ->
                NavigationDrawerItem(label = { Text(l) }, selected = l == "Work", onClick = {},
                    icon = { Icon(Icons.Filled.Circle, null, tint = c, modifier = Modifier.size(14.dp)) },
                    badge = { Text("$n") }, modifier = Modifier.padding(horizontal = 12.dp))
            }
            NavigationDrawerItem(label = { Text("New list") }, selected = false, onClick = {}, icon = { Icon(Icons.Filled.Add, null) },
                modifier = Modifier.padding(horizontal = 12.dp))
        }
    }) { ListScreen(bottomBar = { BottomNav() }) }
}

// ---------- 5. Pickers ----------

const val FIXED_DAY = 1797379200000L // 2026-12-16 UTC

@Composable
fun DateScreen() {
    ListScreen()
    DatePickerDialog(onDismissRequest = {}, confirmButton = { TextButton({}) { Text("OK") } },
        dismissButton = { TextButton({}) { Text("Cancel") } }) {
        DatePicker(rememberDatePickerState(initialSelectedDateMillis = FIXED_DAY + 2 * 86_400_000L, initialDisplayedMonthMillis = FIXED_DAY))
    }
}

@Composable
fun TimeScreen() {
    ListScreen()
    AlertDialog(onDismissRequest = {}, confirmButton = { TextButton({}) { Text("OK") } },
        dismissButton = { TextButton({}) { Text("Cancel") } },
        title = { Text("Select time") }, text = { TimePicker(rememberTimePickerState(15, 0, is24Hour = true)) })
}

@Composable
fun MenuScreen() = ListScreen(menu = {
    DropdownMenu(expanded = true, onDismissRequest = {}) {
        DropdownMenuItem({ Text("Edit") }, {}, leadingIcon = { Icon(Icons.Outlined.Edit, null) })
        DropdownMenuItem({ Text("Add description") }, {}, leadingIcon = { Icon(Icons.Outlined.Notes, null) })
        DropdownMenuItem({ Text("Layout") }, {}, leadingIcon = { Icon(Icons.Outlined.ViewKanban, null) })
        DropdownMenuItem({ Text("Sort") }, {}, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Sort, null) })
        HorizontalDivider()
        DropdownMenuItem({ Text("Share…") }, {}, leadingIcon = { Icon(Icons.Outlined.Share, null) })
        DropdownMenuItem({ Text("Archive") }, {}, leadingIcon = { Icon(Icons.Outlined.Archive, null) })
        DropdownMenuItem({ Text("Delete", color = MaterialTheme.colorScheme.error) }, {},
            leadingIcon = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) })
    }
})

@Composable
fun ListOptionsSheet() {
    ListScreen()
    ModalBottomSheet(onDismissRequest = {}, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Text("List options", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 16.dp))
            Text("Layout", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(bottom = 8.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf("List", "Board", "Calendar").forEachIndexed { i, l ->
                    SegmentedButton(selected = i == 0, onClick = {}, shape = SegmentedButtonDefaults.itemShape(i, 3)) { Text(l) }
                }
            }
            Text("Sort by", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 16.dp))
            listOf("Manual", "Date", "Priority", "Title").forEachIndexed { i, l ->
                ListItem(leadingContent = { RadioButton(i == 0, {}) }, headlineContent = { Text(l) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent))
            }
            HorizontalDivider()
            ListItem(headlineContent = { Text("Show completed") }, trailingContent = { Switch(true, {}) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent))
            ListItem(headlineContent = { Text("Group by section") }, trailingContent = { Switch(true, {}) },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent))
        }
    }
}

// ---------- 6. Search, snackbar, FAB vs quick add ----------

@Composable
fun SearchScreen() {
    Box(Modifier.fillMaxSize()) {
        SearchBar(
            inputField = {
                SearchBarDefaults.InputField(query = "re", onQueryChange = {}, onSearch = {}, expanded = true, onExpandedChange = {},
                    placeholder = { Text("Search tasks") }, leadingIcon = { Icon(Icons.Outlined.Search, null) })
            },
            expanded = true, onExpandedChange = {},
        ) {
            LazyColumn {
                items(allTasks.filter { it.title.contains("re", ignoreCase = true) }) { t ->
                    ListItem(headlineContent = { Text(t.title) }, supportingContent = { Text("Work" + (t.date?.let { " · $it" } ?: "")) },
                        leadingContent = { Checkbox(t.done, {}) }, colors = ListItemDefaults.colors(containerColor = Color.Transparent))
                }
            }
        }
    }
}

@Composable
fun SnackbarScreen() = ListScreen(snackbar = {
    Snackbar(Modifier.padding(12.dp), action = { TextButton({}) { Text("Undo") } }) { Text("Completed “Reply to Maya about the API”") }
})

@Composable
fun FabScreen() = ListScreen(fab = { FloatingActionButton(onClick = {}) { Icon(Icons.Filled.Add, "New task") } }, bottomBar = { BottomNav() })

@Composable
fun QuickAddScreen() {
    ListScreen(bottomBar = { BottomNav() })
    ModalBottomSheet(onDismissRequest = {}, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField("Call the dentist tomorrow 9am", {}, Modifier.weight(1f), label = { Text("New task") })
                Spacer(Modifier.width(8.dp))
                FloatingActionButton({}, shape = CircleShape) { Icon(Icons.AutoMirrored.Filled.Send, "Add") }
            }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AssistChip({}, { Text("Tomorrow 09:00") }, leadingIcon = { Icon(Icons.Outlined.CalendarToday, null, Modifier.size(AssistChipDefaults.IconSize)) })
                AssistChip({}, { Text("Inbox") }, leadingIcon = { Icon(Icons.Outlined.Inbox, null, Modifier.size(AssistChipDefaults.IconSize)) })
                AssistChip({}, { Text("Priority") }, leadingIcon = { Icon(Icons.Outlined.Star, null, Modifier.size(AssistChipDefaults.IconSize)) })
            }
        }
    }
}

@Suppress("unused") private val keepBadge: @Composable () -> Unit = { Badge() }

// ---------- 7. M3 Expressive floating toolbars, with the web pill's items ----------

private val pillItems = listOf(
    "Inbox" to Icons.Outlined.Inbox, "Today" to Icons.Outlined.EventAvailable, "Search" to Icons.Outlined.Search,
    "Routines" to Icons.Outlined.Repeat, "Browse" to Icons.Filled.Menu,
)

@OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PillButtons() = pillItems.forEachIndexed { i, (label, icon) ->
    if (i == 0) androidx.compose.material3.FilledTonalIconButton(onClick = {}) { Icon(icon, label) }
    else IconButton(onClick = {}) { Icon(icon, label) }
}

@OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ToolbarScreen(withFab: Boolean) {
    Box(Modifier.fillMaxSize()) {
        ListScreen()
        Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp)) {
            if (withFab) {
                androidx.compose.material3.HorizontalFloatingToolbar(
                    expanded = true,
                    floatingActionButton = {
                        androidx.compose.material3.FloatingToolbarDefaults.VibrantFloatingActionButton(onClick = {}) { Icon(Icons.Filled.Add, "New task") }
                    },
                    colors = androidx.compose.material3.FloatingToolbarDefaults.vibrantFloatingToolbarColors(),
                ) { PillButtons() }
            } else {
                androidx.compose.material3.HorizontalFloatingToolbar(expanded = true) { PillButtons() }
            }
        }
    }
}
