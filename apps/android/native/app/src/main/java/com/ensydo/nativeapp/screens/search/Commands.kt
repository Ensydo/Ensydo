package com.ensydo.nativeapp.screens.search

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.screens.selection.BatchEvents
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Activity
import com.ensydo.nativeapp.ui.lucide.Bell
import com.ensydo.nativeapp.ui.lucide.CalendarCheck
import com.ensydo.nativeapp.ui.lucide.CalendarPlus
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.lucide.CircleCheck
import com.ensydo.nativeapp.ui.lucide.CircleSlash
import com.ensydo.nativeapp.ui.lucide.Copy
import com.ensydo.nativeapp.ui.lucide.Flag
import com.ensydo.nativeapp.ui.lucide.FolderInput
import com.ensydo.nativeapp.ui.lucide.MessageCircleQuestionMark
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.lucide.Sparkles
import com.ensydo.nativeapp.ui.lucide.Sunrise
import com.ensydo.nativeapp.ui.lucide.Undo2
import com.ensydo.nativeapp.ui.lucide.CalendarX
import com.ensydo.nativeapp.ui.placeGlyph
import com.ensydo.nativeapp.ui.placeLabel
import com.ensydo.nativeapp.store.ReviewPrompt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.fuzzyMatches

/** Whether typed words match a text (the core's `fuzzy_matches`, the web's `fuzzyMatches`); a test passes a fake. */
fun interface TextMatch {
    fun matches(query: String, title: String, words: List<String>): Boolean
}

/** The core's matcher. */
object CoreTextMatch : TextMatch {
    override fun matches(query: String, title: String, words: List<String>): Boolean = rust { fuzzyMatches(query, title, words) }
}

/** The matcher search's commands go by: none (no commands) until the app provides the core's. */
val LocalTextMatch = staticCompositionLocalOf<TextMatch?> { null }

/**
 * The core's batch event a task command sends for task [id] (the card's writes): its JSON built
 * on the core's thread.
 */
fun sendTaskCommand(screens: ScreenSource, id: String, command: CoreCommand) {
    val ids = listOf(id)
    when (command) {
        is CoreCommand.Complete -> {
            BatchEvents.send(screens, if (command.done) "reopen" else "complete", ids)
            if (!command.done) ReviewPrompt.tick(id)
        }
        is CoreCommand.WontDo -> BatchEvents.send(screens, "wontDo", ids) { it.put("series", false) }
        is CoreCommand.Date -> BatchEvents.send(screens, "date", ids) {
            it.put("start", if (command.start == "null") JSONObject.NULL else JSONObject(command.start))
        }
        is CoreCommand.Duplicate -> BatchEvents.duplicate(screens, ids)
        is CoreCommand.Priority -> BatchEvents.priority(screens, ids, command.level)
        is CoreCommand.Move -> BatchEvents.send(screens, "move", ids) { it.put("listId", command.listId).put("notebook", false) }
        CoreCommand.NewTask, is CoreCommand.Go, CoreCommand.Settings -> {}
    }
}

/** What a search command does (the web's `Command.run`): go to a [Place] or a [Page], a new task, Settings, or one of the open task's. */
sealed interface CommandAction {
    data class Place(val place: BarChoice) : CommandAction
    /** A page the bar has no place for (the Reminders tool). */
    data object Reminders : CommandAction
    /** The Updates tool (For you). */
    data object Updates : CommandAction
    /** The Completed page (opened from Browse). */
    data object Completed : CommandAction

    /** The Activity page. */
    data object Activity : CommandAction
    data object NewTask : CommandAction

    /** Ask's sheet. */
    data object Ask : CommandAction
    data object Settings : CommandAction

    /** One of the open task's (its card's): the core's batch event for it ([sendTaskCommand]). */
    data class Task(val command: CoreCommand) : CommandAction
}

/** A command search lists (feature `views.command-palette`), worded by the app; [words] the more it's found by. */
@Immutable
data class PaletteCommand(
    val id: String,
    val label: String,
    val icon: ListGlyph,
    val action: CommandAction,
    val words: List<String> = emptyList(),
) {
    /** The open task's (the web's `task` group). */
    val forTask: Boolean get() = action is CommandAction.Task

    /** Listed while nothing is typed (Move to is found by typing only). */
    val listed: Boolean get() = !(action is CommandAction.Task && action.command is CoreCommand.Move)
}

/** The app's string for one of the core's message names in [CoreCommand.words]; null: one it doesn't have. */
@StringRes
private fun wordRes(name: String): Int? = when (name) {
    "cmd_complete" -> R.string.cmd_complete
    "cmd_wontdo" -> R.string.cmd_wontdo
    "cmd_copy" -> R.string.cmd_copy
    "cmd_move" -> R.string.cmd_move
    else -> null
}

/** The bar's place a Go to goes to, for the places it has (none for the web's tools the app has no page for). */
private fun goPlace(place: String): BarChoice? = when (place) {
    "inbox" -> BarChoice("inbox", ChoiceKind.Inbox)
    "today", "upcoming", "anytime", "someday" -> BarChoice(place, ChoiceKind.View)
    "habits", "calendar" -> BarChoice(place, ChoiceKind.Tool)
    else -> null
}

/**
 * Search's commands from the core's [model], in its order, worded and with their icons (the web's
 * `taskCommands` and `appCommands`). A Go to a page the app doesn't have is left out. [ask]: Ask is on, so its command is too.
 */
@Composable
fun paletteCommands(model: CommandsModel?, ask: Boolean = false): List<PaletteCommand> {
    if (model == null) return emptyList()
    val untitled = stringResource(R.string.untitled)
    val date = stringResource(R.string.cmd_date)
    val priority = stringResource(R.string.priority)
    val moveTo = stringResource(R.string.move_to)
    val goTo = R.string.cmd_go_to
    fun lucide(paths: List<String>) = ListGlyph.Lucide(paths)
    // @feature:ask.ask
    val asks = if (ask) PaletteCommand("ask", stringResource(R.string.ask_command), lucide(LucidePaths.MessageCircleQuestionMark), CommandAction.Ask, listOf("ai", "ki", "ask", "fragen")) else null
    return model.commands.mapNotNull { cmd ->
        val words = cmd.words.mapNotNull { n -> wordRes(n) }.map { stringResource(it) }
        val task = CommandAction.Task(cmd)
        when (cmd) {
            is CoreCommand.Complete -> PaletteCommand(
                "complete",
                stringResource(if (cmd.done) R.string.mark_not_done else R.string.mark_done),
                lucide(if (cmd.done) LucidePaths.Undo2 else LucidePaths.Check),
                task,
                words,
            )
            is CoreCommand.WontDo -> PaletteCommand("wontdo", stringResource(R.string.wontdo_action), lucide(LucidePaths.CircleSlash), task, words)
            is CoreCommand.Date -> {
                val (day, icon) = when (cmd.day) {
                    "today" -> stringResource(R.string.day_today) to LucidePaths.CalendarCheck
                    "tomorrow" -> stringResource(R.string.day_tomorrow) to LucidePaths.Sunrise
                    "nextWeek" -> stringResource(R.string.next_week) to LucidePaths.CalendarPlus
                    else -> stringResource(R.string.no_date) to LucidePaths.CalendarX
                }
                PaletteCommand("date-${cmd.day}", "$date: $day", lucide(icon), task)
            }
            is CoreCommand.Duplicate -> PaletteCommand("duplicate", stringResource(R.string.duplicate), lucide(LucidePaths.Copy), task, words)
            is CoreCommand.Priority -> {
                val level = stringResource(
                    when (cmd.level) {
                        3 -> R.string.priority_high
                        2 -> R.string.priority_medium
                        1 -> R.string.priority_low
                        else -> R.string.priority_none
                    },
                )
                PaletteCommand("priority-${cmd.level}", "$priority: $level", lucide(LucidePaths.Flag), task)
            }
            is CoreCommand.Move -> PaletteCommand("move-${cmd.listId}", "$moveTo ${cmd.name.ifEmpty { untitled }}", lucide(LucidePaths.FolderInput), task, words)
            CoreCommand.NewTask -> PaletteCommand("new-task", stringResource(R.string.new_task), lucide(LucidePaths.Plus), CommandAction.NewTask)
            is CoreCommand.Go -> when {
                cmd.place == "reminders" ->
                    PaletteCommand("go-reminders", stringResource(goTo, stringResource(R.string.tool_reminders)), lucide(LucidePaths.Bell), CommandAction.Reminders)
                cmd.place == "updates" ->
                    PaletteCommand("go-updates", stringResource(goTo, stringResource(R.string.tool_updates)), lucide(LucidePaths.Sparkles), CommandAction.Updates)
                // @feature:history.activity
                cmd.place == "activity" ->
                    PaletteCommand("go-activity", stringResource(goTo, stringResource(R.string.history_tab)), lucide(LucidePaths.Activity), CommandAction.Activity)
                // (The web opens its Archive tool there; here Completed and Archive are pages of their own in Browse.)
                cmd.place == "completed" ->
                    PaletteCommand("go-completed", stringResource(goTo, stringResource(R.string.view_completed)), lucide(LucidePaths.CircleCheck), CommandAction.Completed)
                else -> goPlace(cmd.place)?.let { p ->
                    PaletteCommand("go-${p.value}", stringResource(goTo, placeLabel(p)), placeGlyph(p), CommandAction.Place(p))
                }
            }
            CoreCommand.Settings -> PaletteCommand("settings", stringResource(R.string.shortcut_settings), lucide(LucidePaths.Settings), CommandAction.Settings)
        }
    } + listOfNotNull(asks)
}

/**
 * The commands [typed] asks for (the web's `foundCommands`): after a leading `>` only commands,
 * all of them with nothing more; else the few whose label or words match (the core's
 * `fuzzy_matches`, the web's `matchCommands`), none with nothing typed. Off the main thread.
 */
suspend fun foundCommands(commands: List<PaletteCommand>, typed: String, match: TextMatch): List<PaletteCommand> = withContext(Dispatchers.Default) {
    val only = commandsOnly(typed)
    val query = if (only) typed.trimStart().drop(1) else typed
    when {
        query.isBlank() -> if (only) commands else emptyList()
        else -> commands.filter { match.matches(query, it.label, it.words) }.take(if (only) 50 else 6)
    }
}

/** A leading `>` asks for commands only (the web's `commandsOnly`). */
fun commandsOnly(typed: String): Boolean = typed.trimStart().startsWith(">")
