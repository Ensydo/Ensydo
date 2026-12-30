package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.ui.sticks
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.members.AssigneesModel
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoColors
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRowDensity
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.PlusSpot
import com.ensydo.nativeapp.ui.PressBox
import com.ensydo.nativeapp.ui.plusRoutine
import com.ensydo.nativeapp.ui.plusTarget
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.tap
import androidx.compose.foundation.lazy.itemsIndexed
import com.ensydo.nativeapp.ui.Grounded
import com.ensydo.nativeapp.ui.GroupHead
import com.ensydo.nativeapp.ui.LocalRowGround
import com.ensydo.nativeapp.ui.PageGroups
import com.ensydo.nativeapp.ui.groupGlide
import com.ensydo.nativeapp.ui.groupPlace
import com.ensydo.nativeapp.ui.rowFrame

/*
 * Routines beside tasks (`ListHabits.svelte`, `ListHabitRow.svelte`): a list's routines above its
 * tasks, and the routines due today above Today's. The rows are the core's ([ListRoutine]); a tap
 * on the check checks in today, a tap on the row opens the routine's details ([RoutineLayer]).
 */

/**
 * What the rows do: [check] checks routine in today (the ring's tap), [skip] skips today or
 * doesn't any more (the swipe's other way; null: no skip), [open] opens its details,
 * [join] joins an Each-of-us routine, [add] (the heading's +) makes a new one. [screens] resolves
 * who checked in to their faces (the list's people); null draws the person glyph.
 */
@Immutable
class RoutineTaps(
    val check: (ListRoutine) -> Unit = {},
    val skip: ((ListRoutine) -> Unit)? = null,
    val open: (String) -> Unit = {},
    val join: (String) -> Unit = {},
    val add: (() -> Unit)? = null,
    val screens: ScreenSource? = null,
)

/** The items [routineBlock] adds: its heading and, unless [folded], a row each; none without routines. */
fun routineItems(routines: List<ListRoutine>, folded: Boolean): Int =
    if (routines.isEmpty()) 0 else 1 + if (folded) 0 else routines.size

/**
 * The routines' block as lazy items: [head] (the page's own heading, so the block reads as one of
 * its sections), then a row each unless [folded]. Nothing without routines (the filter hid them,
 * or there are none).
 */
// @feature:habits.in-list @feature:habits.today-strip
fun LazyListScope.routineBlock(
    key: String,
    routines: List<ListRoutine>,
    folded: Boolean,
    taps: RoutineTaps,
    faces: RoutineFaces = emptyMap(),
    /** The page's groups and the block's key among them (P8CiNqqg). */
    groups: PageGroups? = null,
    group: String = key,
    /** The room above the heading when another group comes before it. */
    above: Dp = 0.dp,
    /** It was just opened: its rows wait for their gap. */
    unfolded: Boolean = false,
    /** The page + is dragged over, and where by each row it makes a new routine ([routineSpots]). */
    plus: Chrome? = null,
    spots: (ListRoutine) -> Pair<PlusSpot?, PlusSpot?> = { r -> routineSpots(routines.map { it.id }, r.id) },
    below: (ListRoutine) -> RoutineSpot? = { r -> RoutineSpot.Beside(r.id, before = false) },
    head: @Composable () -> Unit,
) {
    if (routines.isEmpty()) return
    // (Folded: after its last, as a folded section takes a task.)
    val end = if (folded) routines.firstNotNullOfOrNull { spots(it).second } ?: spots(routines.first()).first else null
    item(key = "$key:head", contentType = "routines-head") { Box(groupGlide().padding(top = above).then(if (plus != null) Modifier.plusTarget(plus, end) else Modifier).sticks(group)) { GroupHead(groups, group, alone = folded) { head() } } }
    if (folded) return
    itemsIndexed(routines, key = { _, it -> "$key/" + it.id }, contentType = { _, _ -> "routine" }) { i, r ->
        val (before, after) = spots(r)
        Grounded(groups, group, groupPlace(i, routines.size, groups?.look?.headed == true)) { ListRoutineRow(r, taps, faces[r.listId].orEmpty(), groupGlide(unfolded = unfolded).plusRoutine(plus, r.id, before, after), swipe = true, below = routineBelow(plus, below(r))) }
    }
}

/** Where + makes a new routine by [id] among its group's [ids], [category]'s ([RoutineSpot.Beside]): above it, and below the last. */
// @feature:tasks.add-drag-plus
internal fun routineSpots(ids: List<String>, id: String, category: String? = null): Pair<PlusSpot.Routine, PlusSpot.Routine?> =
    PlusSpot.Routine(RoutineSpot.Beside(id, before = true, category)) to PlusSpot.Routine(RoutineSpot.Beside(id, before = false, category)).takeIf { ids.last() == id }

/** TalkBack's way to + dragged below a routine: a new one at [spot], as a task's row has (null: not there). */
// @feature:tasks.add-drag-plus
@Composable
internal fun routineBelow(ui: Chrome?, spot: RoutineSpot?): List<CustomAccessibilityAction> {
    val label = stringResource(R.string.add_routine_below)
    if (ui == null || spot == null) return emptyList()
    return listOf(CustomAccessibilityAction(label) { ui.openRoutineEditor(RoutineEditing.New(spot = spot)); true })
}

/**
 * A routine's row (`ListHabitRow.svelte`), laid out as a task's row: today's check (or, for an
 * Each-of-us routine the user isn't in, its icon), the name, how far it is, who checked in today,
 * Today's list name, and Join at the end. The whole row opens its details. With [swipe] (not in a
 * board's column, where a sideways swipe scrolls the board) a swipe checks in or skips today
 * ([routineSwipes]), and TalkBack offers both as actions, and what's [below] ([routineBelow]).
 */
// @feature:habits.in-list @feature:habits.today-strip
@Composable
fun ListRoutineRow(r: ListRoutine, taps: RoutineTaps, people: Map<String, CardAssignee> = emptyMap(), modifier: Modifier = Modifier, swipe: Boolean = false, below: List<CustomAccessibilityAction> = emptyList()) {
    val c = LocalColors.current
    val density = LocalRowDensity.current
    val ink = c.routineInk(r.color)
    val name = r.name.ifEmpty { stringResource(R.string.untitled) }
    // @feature:habits.swipe
    val swipes = if (swipe) routineSwipes(r, taps) else null
    val actions = swipes?.accessibility.orEmpty() + below
    RoutineSwipeBox(swipes?.actions, modifier.fillMaxWidth().rowFrame()) { fill -> Box(
        fill
            .fillMaxWidth()
            .tap { taps.open(r.id) }
            .then(if (actions.isNotEmpty()) Modifier.semantics { customActions = actions } else Modifier)
            .testTag("list-habit")
            .padding(start = 8.dp, end = 8.dp, top = density.top, bottom = density.bottom),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 30.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.width(30.dp).heightIn(min = 30.dp), contentAlignment = Alignment.CenterStart) {
                if (r.takesPart) {
                    val label = when {
                        r.kind == "avoid" -> stringResource(R.string.routine_card_slip_log_for, name)
                        r.more -> stringResource(R.string.habit_add_one, name)
                        else -> stringResource(R.string.habit_check, name)
                    }
                    val doneWord = stringResource(R.string.habit_state_done)
                    RoutineCheck(
                        r,
                        ink,
                        c,
                        Modifier
                            .offset(x = (-1).dp)
                            .clip(CircleShape)
                            .then(if (swipes != null) Modifier.noSwipe() else Modifier)
                            .tap(role = Role.Button) { taps.check(r) }
                            .semantics {
                                contentDescription = label
                                if (r.done && r.kind != "avoid") stateDescription = doneWord
                            }
                            .testTag("habit-check"),
                    )
                } else {
                    RoutineIcon(r.icon, ink.icon, 16.dp)
                }
            }
            // The name and its details, then Join at the row's end (the heading's rule's).
            Row(Modifier.weight(1f, fill = r.join), verticalAlignment = Alignment.CenterVertically) {
                Txt(name, Type.rowTitle, c.foreground, Modifier.weight(1f, fill = false).testTag("list-habit-name"))
                val progress = r.progress
                if (r.takesPart && progress != null) {
                    Spacer(Modifier.width(8.dp))
                    Txt(progressText(progress), Type.xs, c.mutedForeground, Modifier.testTag("list-habit-progress"))
                }
                if (r.checkedBy.isNotEmpty()) {
                    Spacer(Modifier.width(8.dp))
                    Faces(r, people, c)
                }
                val list = r.listName
                if (list != null) {
                    Spacer(Modifier.width(8.dp))
                    Txt(list.ifEmpty { stringResource(R.string.untitled) }, Type.xs, c.mutedForeground, Modifier.widthIn(max = 128.dp).testTag("list-habit-list"))
                }
            }
            if (r.join) {
                Spacer(Modifier.width(8.dp))
                JoinPill { taps.join(r.id) }
            }
        }
    } }
}

/** "2/3" (times) or "12 / 20 pages" (an amount): `progressText`'s words for the core's numbers. */
@Composable
internal fun progressText(p: Progress): String {
    val unit = p.unit
    return if (unit == null || unit == "times") num(p.done) + "/" + num(p.need) else ofText(p.done, p.need, unit)
}

/** The check's diameter: a list row's (`HabitCheck` sm on a phone), 2 dp wider than a task's box. */
private val CHECK = 21.dp

/**
 * Today's check (`HabitCheck.svelte` sm): a circle in the routine's colour, filled with a tick
 * once done, else a still pie of how far today got (Avoid's slips in orange). Nothing moves, so
 * it's the same with animations off.
 */
@Composable
private fun RoutineCheck(r: ListRoutine, ink: RoutineInk, c: EnsydoColors, modifier: Modifier = Modifier) {
    val avoid = r.kind == "avoid"
    val slipped = avoid && r.fraction > 0
    val ring = if (slipped) c.tintTone("orange").fill else ink.mark
    val done = r.done && !avoid
    Box(modifier.size(CHECK), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(CHECK)) {
            val stroke = 2.dp.toPx()
            val radius = size.minDimension / 2f
            if (done) {
                drawCircle(ring, radius)
            } else {
                if (r.fraction > 0) {
                    drawArc(ring.copy(alpha = if (slipped) 0.45f else 0.30f), -90f, (r.fraction.coerceAtMost(1.0) * 360).toFloat(), useCenter = true)
                }
                drawCircle(ring, radius - stroke / 2, style = androidx.compose.ui.graphics.drawscope.Stroke(width = stroke))
            }
        }
        if (done) Ico(LucidePaths.Check, ink.on, 14.dp, stroke = 3f)
    }
}

/** Who checked in today (Together): up to four faces, a little over each other; someone not in [people] the person glyph. */
@Composable
private fun Faces(r: ListRoutine, people: Map<String, CardAssignee>, c: EnsydoColors) {
    Row(Modifier.testTag("list-habit-faces"), horizontalArrangement = Arrangement.spacedBy((-4).dp)) {
        for (id in r.checkedBy.take(4)) {
            val who = people[id] ?: CardAssignee(id, "", false, "", "")
            Box(Modifier.border(2.dp, LocalRowGround.current?.tint?.fill ?: c.background, CircleShape).padding(2.dp)) { PersonAvatar(who, FACE) }
        }
    }
}

/** The people of the lists the rows' faces are in: list id to user id to their avatar. */
typealias RoutineFaces = Map<String, Map<String, CardAssignee>>

/**
 * The faces for [routines]' rows: each list's people (the core's members screen), watched once
 * per list with someone checked in, not once per row. Empty without [screens].
 */
@Composable
fun rememberRoutineFaces(routines: List<ListRoutine>, screens: ScreenSource?): RoutineFaces {
    if (screens == null) return emptyMap()
    val lists = remember(routines) { routines.mapNotNullTo(LinkedHashSet()) { r -> r.listId?.takeIf { r.checkedBy.isNotEmpty() } }.toList() }
    val out = HashMap<String, Map<String, CardAssignee>>()
    for (id in lists) {
        key(id) {
            val model by rememberCoreScreen(screens, AssigneesModel.key(id), "members", AssigneesModel::parse)
            val people = remember(model) { model?.people?.associate { it.first.id to it.first }.orEmpty() }
            out[id] = people
        }
    }
    return out
}

private val FACE: Dp = 16.dp

/** Join (`ListHabitRow.svelte`'s outline button): the user joins the routine. */
@Composable
internal fun JoinPill(tag: String = "list-habit-join", onClick: () -> Unit) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(EnsydoTokens.radius.control)
    PressBox(
        onClick,
        Modifier
            .heightIn(min = 32.dp)
            .testTag(tag),
        shape = shape,
        fill = c.fillQuiet,
    ) {
        Txt(stringResource(R.string.habit_join), Type.rowMedium, c.foreground, Modifier.padding(horizontal = 12.dp))
    }
}

private fun sample(
    id: String,
    name: String,
    kind: String,
    color: String?,
    done: Boolean = false,
    fraction: Double = 0.0,
    progress: Progress? = null,
    listName: String? = null,
    checkedBy: List<String> = emptyList(),
    join: Boolean = false,
) = ListRoutine(id, name, null, color, kind, done, fraction, progress, "home", listName, checkedBy, takesPart = !join, join = join, more = progress != null)

/** A list's routines with each look a row has, for previews and the screenshot tests. */
internal val sampleListRoutines = listOf(
    sample("r1", "Read", "build", "blue", fraction = 0.6, progress = Progress(12.0, 20.0, "pages")),
    sample("r2", "Stretch", "build", null, done = true, fraction = 1.0),
    sample("r3", "Water the plants", "chore", "green", fraction = 0.5, progress = Progress(1.0, 2.0, null), checkedBy = listOf("u1", "u2")),
    sample("r4", "", "avoid", null, fraction = 0.5),
    sample("r5", "Morning run", "build", "orange", join = true),
)

/** Today's routines (each with its list's name), for previews and the screenshot tests. */
internal val sampleTodayRoutines = listOf(
    sample("r1", "Read", "build", "blue", fraction = 0.6, progress = Progress(12.0, 20.0, "pages"), listName = "Home"),
    sample("r3", "Water the plants", "chore", "green", fraction = 0.5, progress = Progress(1.0, 2.0, null), listName = "Home", checkedBy = listOf("u1")),
    sample("r2", "Stretch", "build", null, done = true, fraction = 1.0, listName = "Health"),
)
