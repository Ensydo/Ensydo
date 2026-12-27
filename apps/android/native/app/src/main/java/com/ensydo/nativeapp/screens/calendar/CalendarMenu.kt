package com.ensydo.nativeapp.screens.calendar

import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.Chrome
import androidx.compose.runtime.Stable
import androidx.compose.foundation.ScrollState
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.FocusRing
import com.ensydo.nativeapp.ui.HeaderCard
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalMotion
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MenuGroups
import com.ensydo.nativeapp.ui.MenuRow
import com.ensydo.nativeapp.ui.Switch
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.CalendarX
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.Layers
import com.ensydo.nativeapp.ui.lucide.ListTodo

/** The pages of the calendar's menu. */
enum class MenuPage { Main, Layers }

/** Which [page] of the calendar's menu is open (null: closed), held by the app with its other cards ([Chrome.headerMenu]). */
@Stable
class MenuPlace(val page: () -> MenuPage?, val go: (MenuPage?) -> Unit)

/** The calendar's menu in this [Chrome]. */
@Composable
internal fun rememberMenuPlace(ui: Chrome) = remember(ui) {
    MenuPlace({
        when (ui.headerMenu) {
            HeaderMenu.Calendar -> MenuPage.Main
            HeaderMenu.CalendarLayers -> MenuPage.Layers
            else -> null
        }
    }) {
        ui.headerMenu = when (it) {
            MenuPage.Main -> HeaderMenu.Calendar
            MenuPage.Layers -> HeaderMenu.CalendarLayers
            null -> null
        }
    }
}

/** One of its own (a preview, a test). */
@Composable
internal fun rememberMenuPlace(): MenuPlace {
    var page by remember { mutableStateOf<MenuPage?>(null) }
    return remember { MenuPlace({ page }) { page = it } }
}

/**
 * The calendar's ⋮ as a card, like a list's (XZb9lxV5): the views, where no host's switch has them
 * ([onPick]); Plan, where the header has no button for it ([plan]); done tasks and declined events;
 * and, on a [page] of its own in the same card, what the calendar shows. The switches stay open
 * for the next one. [page] null: closed.
 */
// @feature:calendar.views @feature:calendar.layers
@Composable
internal fun CalendarMenu(
    page: MenuPage?,
    onPage: (MenuPage?) -> Unit,
    range: CalendarRange,
    onPick: ((CalendarRange) -> Unit)?,
    plan: PlanUi?,
    layersOf: @Composable () -> ScreenState<CalendarLayersModel>,
    onShow: (LayerChanges) -> Unit,
) {
    // Done or declined tapped before the layers were read: sent once they are, each turned from
    // what the layers then say (the menu drew them loading, not on or off), also when the card is
    // closed by then; dropped when the layers can't be read.
    var pending by remember { mutableStateOf(emptySet<String>()) }
    if (pending.isNotEmpty()) {
        val layers = layersOf()
        LaunchedEffect(layers, pending) {
            when (layers) {
                is ScreenState.Ready -> for (key in pending) onShow(turned(key, layers.model.on(key)))
                ScreenState.Missing, ScreenState.Failed -> Unit
                else -> return@LaunchedEffect
            }
            pending = emptySet()
        }
    }
    // (Closing, it keeps the page it had.)
    var last by remember { mutableStateOf(MenuPage.Main) }
    val shown = page ?: last
    LaunchedEffect(shown) { last = shown }
    // (Each page from its top.)
    val scroll = remember(shown) { ScrollState(0) }
    HeaderCard(open = page != null, onDismiss = { onPage(null) }, Modifier.testTag("calendar-menu"), aboveBar = true, scroll = scroll) {
        // The layers are read while the card is there.
        val read = layersOf()
        val layers = (read as? ScreenState.Ready)?.model
        BackHandler(enabled = page == MenuPage.Layers) { onPage(MenuPage.Main) }
        val motion = LocalMotion.current
        val way = with(LocalDensity.current) { SLIDE.roundToPx() }
        AnimatedContent(
            shown,
            transitionSpec = {
                val on = if (targetState == MenuPage.Layers) 1 else -1
                val ms = EnsydoTokens.duration.move
                (fadeIn(motion.tween(ms)) + slideInHorizontally(motion.tween(ms, easing = Ease.Menu)) { way * on })
                    .togetherWith(fadeOut(motion.tween(EnsydoTokens.duration.menuOut)) + slideOutHorizontally(motion.tween(ms, easing = Ease.Menu)) { -way * on })
                    .using(SizeTransform(clip = true) { _, _ -> motion.tween(ms, easing = Ease.Menu) })
            },
            contentAlignment = Alignment.TopStart,
            label = "calendar-menu",
        ) { at ->
            val name = stringResource(if (at == MenuPage.Main) R.string.more else R.string.calendar_layers)
            Column(Modifier.fillMaxWidth().semantics { paneTitle = name }) {
                if (at == MenuPage.Layers) {
                    CalendarLayers(layers, onShow, onBack = { onPage(MenuPage.Main) }, failed = read == ScreenState.Failed || read == ScreenState.Missing)
                } else {
                    MainPage(layers, range, onPick, plan, onPage, onShow) { key -> pending = if (key in pending) pending - key else pending + key }
                }
            }
        }
    }
}

private fun CalendarLayersModel.on(key: String) = if (key == DONE) completed else declined

/** What [key] shows, turned over from [on]. */
private fun turned(key: String, on: Boolean) = if (on) LayerChanges(emptyList(), listOf(key)) else LayerChanges(listOf(key), emptyList())

@Composable
private fun MainPage(
    layers: CalendarLayersModel?,
    range: CalendarRange,
    onPick: ((CalendarRange) -> Unit)?,
    plan: PlanUi?,
    onPage: (MenuPage?) -> Unit,
    onShow: (LayerChanges) -> Unit,
    /** One tapped before [layers] were read. */
    onWait: (String) -> Unit,
) {
    val c = LocalColors.current
    MenuGroups(
        {
            if (onPick != null) for (r in CalendarRange.entries) {
                MenuRow(null, stringResource(r.label), "calendar-view-${r.tag}", Modifier.semantics { selected = r == range }, end = checked(r == range)) {
                    onPage(null)
                    if (r != range) onPick(r)
                }
            }
        },
        {
            // @feature:calendar.plan-mode
            if (plan != null) {
                MenuRow(LucidePaths.ListTodo, stringResource(R.string.calendar_plan), "calendar-plan", Modifier.semantics { toggleableState = ToggleableState(plan.state.on) }, end = checked(plan.state.on)) {
                    onPage(null)
                    plan.state.on = !plan.state.on
                }
            }
        },
        {
            // @feature:calendar.layers
            for ((key, icon, label) in listOf(
                Triple(DONE, LucidePaths.CircleCheck, R.string.calendar_completed),
                Triple(DECLINED, LucidePaths.CalendarX, R.string.calendar_declined),
            )) {
                val on = layers?.on(key)
                MenuSwitch(icon, stringResource(label), on, "calendar-show-$key") { if (on == null) onWait(key) else onShow(turned(key, on)) }
            }
        },
        {
            MenuRow(
                LucidePaths.Layers,
                stringResource(R.string.calendar_layers),
                "calendar-layers",
                sub = when {
                    layers == null -> null
                    layers.hidden > 0 -> stringResource(R.string.show_row_hidden, layers.hidden)
                    else -> stringResource(R.string.filter_all)
                },
                end = { Ico(LucidePaths.ChevronRight, c.mutedForeground, 18.dp) },
            ) { onPage(MenuPage.Layers) }
        },
    )
}

private fun checked(on: Boolean): (@Composable () -> Unit)? = if (on) ({ Ico(LucidePaths.Check, LocalColors.current.foreground, 18.dp) }) else null

/** A menu's row that's [on] or off; null: not read yet, loading, neither. */
@Composable
private fun MenuSwitch(icon: List<String>, label: String, on: Boolean?, tag: String, onToggle: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(EnsydoTokens.radius.control))
            .then(
                if (on != null) {
                    Modifier.toggleable(on, interactionSource = null, indication = FocusRing, role = Role.Switch) { onToggle() }
                } else {
                    Modifier.clickable(interactionSource = null, indication = FocusRing, role = Role.Switch, onClick = onToggle)
                },
            )
            .testTag(tag)
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Ico(icon, c.foreground, 18.dp)
        // German at large text takes a second line.
        Txt(label, Type.row, c.foreground, Modifier.weight(1f), maxLines = 2)
        if (on != null) {
            Switch(checked = on, onCheckedChange = null)
        } else {
            Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(16.dp).testTag("$tag-loading"), color = c.mutedForeground, strokeWidth = 2.dp)
            }
        }
    }
}

private const val DONE = "completed"
private const val DECLINED = "declined"

/** How far one page slides out as the other comes in. */
private val SLIDE = 24.dp
