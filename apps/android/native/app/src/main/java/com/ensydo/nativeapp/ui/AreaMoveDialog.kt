package com.ensydo.nativeapp.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.BrowseModel
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.ShareAsk
import com.ensydo.nativeapp.screens.share.ListShareHost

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
 * [browse] says (the list's `asks`, the core's); null when the list or the area isn't there.
 */
fun arrangeMove(browse: BrowseModel, id: String, area: String?, to: Int): AreaMove? {
    val from = browse.areas.firstOrNull { g -> g.lists.any { it.id == id } } ?: return null
    val place = from.lists.first { it.id == id }
    val into = browse.areas.firstOrNull { it.id == area && (area != null || !it.shared) } ?: return null
    return AreaMove(id, area, to, if (into === from) null else place.asks[into.id], place.name, into.name.orEmpty())
}

/**
 * The question a list's move asks when it changes who sees the list (the web's AreaMoveDialog):
 * into a shared area "Share … ?" (Cancel, Share); out of the shared area that shares it "Stop
 * sharing … ?" (Cancel, Keep sharing, Stop sharing). [onAnswer] gets whether it moves and whether
 * it stops being shared; Cancel, back or a tap outside leave it where it is.
 */
// @feature:areas.share-confirm
@Composable
fun AreaMoveDialog(move: AreaMove, onAnswer: (go: Boolean, stop: Boolean) -> Unit) {
    val untitled = stringResource(R.string.untitled)
    val list = move.listName.ifEmpty { untitled }
    val ask = move.ask ?: return
    val area = when (ask) {
        ShareAsk.Share -> move.areaName
        is ShareAsk.Unshare -> ask.area
    }.ifEmpty { untitled }
    val share = ask == ShareAsk.Share
    ConfirmSheet(
        tag = "area-move",
        title = stringResource(if (share) R.string.area_share_title else R.string.area_unshare_title, list),
        text = stringResource(if (share) R.string.area_share_body else R.string.area_unshare_body, area, list),
        action = stringResource(if (share) R.string.area_share_confirm else R.string.area_unshare_confirm),
        yes = if (share) "area-move-share" else "area-move-stop",
        destructive = !share,
        other = if (share) null else OtherAnswer(stringResource(R.string.area_unshare_keep), "area-move-keep") { onAnswer(true, false) },
        onConfirm = { onAnswer(true, !share) },
        onCancel = { onAnswer(false, false) },
    )
}

/**
 * A Stop sharing that failed: list [list] (named [name]) moved, but its people still have it;
 * [stillIn]: some are still in a list inside it (the core's `still_in_lists`), else the server
 * wasn't reached.
 */
@Immutable
data class UnshareFailed(val list: String, val name: String, val stillIn: Boolean = false)

/**
 * Says a Stop sharing failed ([failed]) and offers the list's Share sheet, where its people can be
 * removed one by one; [onGone] once it's closed or the sheet opens. The sheet stays until closed.
 */
// @feature:areas.share-confirm
@Composable
fun UnshareFailedHost(failed: UnshareFailed?, screens: ScreenSource, server: String?, onGone: () -> Unit) {
    var sharing by remember { mutableStateOf<UnshareFailed?>(null) }
    failed?.let { f ->
        UnshareFailedDialog(f, onShare = {
            sharing = f
            onGone()
        }, onDismiss = onGone)
    }
    ListShareHost(sharing?.list, sharing?.name.orEmpty(), screens, server) { sharing = null }
}

/** The note itself: what happened, OK, and Share… to remove them there. */
@Composable
fun UnshareFailedDialog(failed: UnshareFailed, onShare: () -> Unit, onDismiss: () -> Unit) {
    val list = failed.name.ifEmpty { stringResource(R.string.untitled) }
    ConfirmSheet(
        tag = "unshare-failed",
        title = stringResource(R.string.area_unshare_failed_title, list),
        text = stringResource(if (failed.stillIn) R.string.area_unshare_failed_still_in else R.string.area_unshare_failed_body),
        action = stringResource(R.string.share_list),
        yes = "unshare-failed-share",
        destructive = false,
        cancel = stringResource(R.string.area_unshare_failed_close),
        no = "unshare-failed-ok",
        onConfirm = onShare,
        onCancel = onDismiss,
    )
}
