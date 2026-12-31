package com.ensydo.nativeapp.screens.tags

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.screens.settings.parseTagSettings
import com.ensydo.nativeapp.ui.ColorChoice
import com.ensydo.nativeapp.ui.ColorPicker
import com.ensydo.nativeapp.ui.ColorSwatches
import com.ensydo.nativeapp.ui.CoreColorPicker
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MenuRow
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetDone
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.automaticSwatch
import com.ensydo.nativeapp.ui.HeldSheet
import com.ensydo.nativeapp.ui.lucide.Palette
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.SheetGroup
import com.ensydo.nativeapp.ui.SheetGroups
import com.ensydo.nativeapp.ui.SheetHead
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import uniffi.ensydo_core_uniffi.tagRenameMerges

/** What a tag's ⋮ has open: its colour's sheet or the rename sheet. */
enum class TagAsk { Colour, Rename }

/**
 * The tag whose page is on screen, for the header's ⋮ (the web's PageHeader `tag-menu`): its
 * name and colour as the core's tag view has them, and which of its sheets is open.
 */
// @feature:tags.view
@Stable
class TagPage {
    /** The tag shown; null when no tag's page is on screen. */
    var tag by mutableStateOf<String?>(null)

    /** Its colour (the core's `tagColor`); null until the view's model came. */
    var colour by mutableStateOf<TagColour?>(null)

    /** The sheet open from its ⋮; null: none. */
    var ask by mutableStateOf<TagAsk?>(null)

    /** The page that set [tag] (its composition's own token): only it clears what it set. */
    private var owner: Any? = null

    /** Page [by] shows [name]: the ⋮ is its. */
    fun shows(by: Any, name: String) {
        owner = by
        tag = name
    }

    /** Page [by] has its colour [c]; nothing when another page has taken over. */
    fun coloured(by: Any, c: TagColour?) {
        if (owner === by) colour = c
    }

    /** Page [by] is gone: what it set goes, unless another page has taken over (the same tag's too). */
    fun left(by: Any) {
        if (owner !== by) return
        owner = null
        tag = null
        colour = null
        ask = null
    }
}

/** The tag's page's own ⋮ rows (the web's `tagItems`): its colour and Rename; [TagRemoveRow] is the menu's last. */
// @feature:tags.view
@Composable
internal fun TagMenuRows(page: TagPage, onClose: () -> Unit) {
    if (page.tag == null) return
    // (On the web its colour is on the heading's icon; here it's a row, as a list's is in Edit list.)
    MenuRow(LucidePaths.Palette, stringResource(R.string.colour), tag = "tag-colour") {
        onClose()
        page.ask = TagAsk.Colour
    }
    MenuRow(LucidePaths.Pencil, stringResource(R.string.rename_tag), tag = "tag-rename-item") {
        onClose()
        page.ask = TagAsk.Rename
    }
}

/** The tag's page's Remove from all tasks. */
// @feature:tags.view
@Composable
internal fun TagRemoveRow(page: TagPage, onClose: () -> Unit, onRemove: (String) -> Unit) {
    val tag = page.tag ?: return
    MenuRow(LucidePaths.X, stringResource(R.string.delete_tag), tag = "tag-remove-item", ink = LocalColors.current.destructive) {
        onClose()
        onRemove(tag)
    }
}

/**
 * The sheets a tag's ⋮ opens: its colour (picked at once, the core's swatches with Automatic as
 * none) and Rename (the web's TagRenameDialog: a name that exists merges the two).
 */
// @feature:tags.view
@Composable
fun TagSheets(
    page: TagPage,
    onRename: (from: String, to: String) -> Unit,
    onColor: (tag: String, color: String?) -> Unit,
    screens: ScreenSource,
    colors: ColorPicker = CoreColorPicker,
) {
    val tag = page.tag
    HeldSheet(tag.takeIf { page.ask == TagAsk.Colour }, onDismiss = { page.ask = null }) { TagColourBody(it, page.colour, colors, onColor, onDone = { page.ask = null }) }
    HeldSheet(tag.takeIf { page.ask == TagAsk.Rename }, onDismiss = { page.ask = null }) { of ->
        // The tags in use, as Settings → Tags lists them: which one a name merges with.
        val tags = rememberCoreScreen(screens, Route.Settings.coreKey, "settings", ::parseTagSettings).value
        TagRenameBody(of, tags.orEmpty().map { it.tag }) { name ->
            page.ask = null
            onRename(of, name)
        }
    }
}

/** The tag's colour: the core's swatches for the colour picked (none: its automatic one), each pick saved at once. */
@Composable
internal fun ColumnScope.TagColourBody(tag: String, colour: TagColour?, colors: ColorPicker, onColor: (tag: String, color: String?) -> Unit, onDone: () -> Unit) {
    val stored = colour?.stored
    var choice by remember(tag) { mutableStateOf<ColorChoice?>(null) }
    // Picks asked for and not yet answered: while there are any the stored colour is older than
    // what's being picked, so it doesn't reset the swatches (as Settings → Tags).
    var pending by remember(tag) { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val picks = remember { Mutex() }
    LaunchedEffect(tag, stored) {
        if (pending > 0 || (choice != null && choice?.color == stored)) return@LaunchedEffect
        val next = colors.pick(stored, null)
        if (pending == 0) choice = next
    }
    // (The web's `tag_colour`, its phone sheet's title.)
    SheetHead(stringResource(R.string.colour), end = { SheetDone(onClick = onDone) })
    SheetGroups(Modifier.testTag("tag-colour-sheet")) {
        choice?.panel?.let { panel ->
            SheetGroup {
                ColorSwatches(panel, label = false, none = colour?.let { automaticSwatch(it.auto) }) { pick ->
                    pending++
                    scope.launch {
                        try {
                            picks.withLock {
                                val next = colors.pick(choice?.color ?: stored, pick)
                                choice = next
                                onColor(tag, next.color)
                            }
                        } finally {
                            pending--
                        }
                    }
                }
            }
        }
    }
}

/** Which of the tags in use renaming one to what's typed merges it with (the core's `rename_merges`); a test passes a fake. */
internal fun interface TagMerges {
    suspend fun with(tag: String, name: String, tags: List<String>): String?
}

/** The core's. */
internal object CoreTagMerges : TagMerges {
    override suspend fun with(tag: String, name: String, tags: List<String>): String? =
        withContext(Dispatchers.Default) { rust { tagRenameMerges(tag, name, tags) } }
}

/** Rename tag: its name to change; Save sends it as typed (the core cleans it, and ignores one that changes nothing). */
@Composable
internal fun ColumnScope.TagRenameBody(tag: String, tags: List<String> = emptyList(), merges: TagMerges = CoreTagMerges, onSave: (String) -> Unit) {
    var name by rememberSaveable(tag) { mutableStateOf(tag) }
    val merging by produceState<String?>(null, tag, name, tags) { value = if (tags.isEmpty()) null else merges.with(tag, name, tags) }
    SheetHead(stringResource(R.string.tag_rename_title))
    SheetGroups(Modifier.testTag("tag-rename")) {
        SheetGroup {
            // (The web's maxlength.)
            SheetField(
                stringResource(R.string.tag_name),
                name,
                { name = it.take(64) },
                tag = "tag-rename-input",
                ime = ImeAction.Done,
                inset = 0.dp,
                onDone = { if (name.isNotBlank()) onSave(name) },
            )
            // A name another tag has: which one (the web's `merging`), in the note's place.
            val into = merging
            Txt(
                if (into != null) stringResource(R.string.tag_rename_merge, into) else stringResource(R.string.settings_tags_rename_note),
                Type.meta,
                LocalColors.current.mutedForeground,
                Modifier.announced().testTag(if (into != null) "tag-rename-merge" else "tag-rename-note"),
                maxLines = 4,
            )
        }
        // Scrolls with the field: on a phone held sideways the keyboard leaves room for one of them.
        PrimaryButton(stringResource(R.string.action_save), "tag-rename-save", enabled = name.isNotBlank(), modifier = Modifier.fillMaxWidth()) { onSave(name) }
    }
}
