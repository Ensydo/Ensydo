package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.ShareAsk

/**
 * A list's move into or out of an area ([area] null: no area; [to] its index among the lists shown
 * there, null after them), with what it asks first ([ask], the core's: it changes who sees the
 * list) and the names the question shows.
 */
@Immutable
data class AreaMove(
    val list: String,
    val area: String?,
    val to: Int? = null,
    val ask: ShareAsk? = null,
    val listName: String = "",
    val areaName: String = "",
)

/**
 * Arrange's drop of list [id] into [area] at [to], with what it asks first as Browse's model
 * [browse] says (the list's `asks` and `leaves`); null when the list or the area isn't there.
 */
fun arrangeMove(browse: BrowseModel, id: String, area: String?, to: Int): AreaMove? {
    val from = browse.areas.firstOrNull { g -> g.lists.any { it.id == id } } ?: return null
    val place = from.lists.first { it.id == id }
    val into = browse.areas.firstOrNull { it.id == area && (area != null || !it.shared) } ?: return null
    return AreaMove(id, area, to, if (into === from) null else place.askInto(into, browse.areas), place.name, into.name.orEmpty())
}

/**
 * The question a list's move asks when it changes who sees the list (the web's AreaMoveDialog):
 * into a shared area "Share … ?" (Cancel, Share); out of the shared area that shares it "Stop
 * sharing … ?" (Cancel, Keep sharing, Stop sharing). [onAnswer] gets whether it moves and whether
 * it stops being shared; Cancel, back or a tap outside leave it where it is.
 */
// @feature:areas.share-confirm
@OptIn(ExperimentalComposeUiApi::class, ExperimentalLayoutApi::class)
@Composable
fun AreaMoveDialog(move: AreaMove, onAnswer: (go: Boolean, stop: Boolean) -> Unit) {
    val c = LocalColors.current
    val untitled = stringResource(R.string.untitled)
    val list = move.listName.ifEmpty { untitled }
    val ask = move.ask ?: return
    val area = when (ask) {
        ShareAsk.Share -> move.areaName
        is ShareAsk.Unshare -> ask.area
    }.ifEmpty { untitled }
    val share = ask == ShareAsk.Share
    AlertDialog(
        onDismissRequest = { onAnswer(false, false) },
        // A window of its own: the root's testTagsAsResourceId doesn't reach it.
        modifier = Modifier.padding(horizontal = 24.dp).semantics { testTagsAsResourceId = true }.testTag("area-move-dialog"),
        properties = DialogProperties(usePlatformDefaultWidth = false),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = { Text(stringResource(if (share) R.string.area_share_title else R.string.area_unshare_title, list)) },
        text = { Text(stringResource(if (share) R.string.area_share_body else R.string.area_unshare_body, area, list)) },
        confirmButton = {
            FlowRow(horizontalArrangement = Arrangement.End) {
                TextButton(onClick = { onAnswer(false, false) }, modifier = Modifier.testTag("area-move-cancel")) {
                    Text(stringResource(R.string.action_cancel), color = c.foreground)
                }
                if (share) {
                    TextButton(onClick = { onAnswer(true, false) }, modifier = Modifier.testTag("area-move-share")) {
                        Text(stringResource(R.string.area_share_confirm), color = c.primary)
                    }
                } else {
                    TextButton(onClick = { onAnswer(true, false) }, modifier = Modifier.testTag("area-move-keep")) {
                        Text(stringResource(R.string.area_unshare_keep), color = c.foreground)
                    }
                    TextButton(onClick = { onAnswer(true, true) }, modifier = Modifier.testTag("area-move-stop")) {
                        Text(stringResource(R.string.area_unshare_confirm), color = c.destructive)
                    }
                }
            }
        },
    )
}
