package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.SyncLimit
import com.ensydo.nativeapp.ui.lucide.TriangleAlert
import com.ensydo.nativeapp.ui.lucide.X
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * The banner for a sync the server's limits held back, or refused for this version: the web's
 * `syncLimitNotice` banner (apps/web/src/lib/sync-limit.ts, Notices.svelte) under the page's
 * title, until it's closed or a sync gets through. [limit]: which; [onClose]: its ×.
 */
@Immutable
data class SyncNoticeView(val limit: SyncLimit, val onUpdate: (Context) -> Unit = {}, val onClose: () -> Unit)

/** The sync limit's banner a [Page] shows under its title; null: none. */
val LocalSyncNotice = compositionLocalOf<SyncNoticeView?> { null }

/** The limit's words: what held the sync back, and that the changes stay on this device. */
internal fun SyncLimit.words(): Pair<Int, Int> = when (this) {
    SyncLimit.Storage -> R.string.sync_limit_storage to R.string.sync_limit_storage_detail
    SyncLimit.SharedStorage -> R.string.sync_limit_shared_storage to R.string.sync_limit_shared_storage_detail
    SyncLimit.Lists -> R.string.sync_limit_lists to R.string.sync_limit_lists_detail
    SyncLimit.Writes -> R.string.sync_limit_writes to R.string.sync_limit_writes_detail
    SyncLimit.Refused -> R.string.sync_refused to R.string.sync_refused_detail
    SyncLimit.Update -> R.string.sync_update to R.string.sync_update_detail
}

// @feature:sync.limits
// @feature:sync.update-required
@Composable
fun SyncBanner(view: SyncNoticeView, modifier: Modifier = Modifier) {
    val (title, detail) = view.limit.words()
    val context = LocalContext.current
    // Too old for the server: Update (store/AppUpdate.kt), which is what gets it syncing again.
    val update = view.limit == SyncLimit.Update
    Banner(
        stringResource(title),
        stringResource(detail),
        onClose = view.onClose,
        modifier = modifier.testTag("sync-notice"),
        action = if (update) stringResource(R.string.update_app_short) to { view.onUpdate(context) } else null,
    )
}

/**
 * A banner (the web's Banner.svelte, one design for every banner): the islands' material and
 * shadow without an edge line (no hairlines), its tone only in the icon's disc (a problem's warning
 * sign red; an [offer]'s [icon] in the accent), the title and its detail, then its button under the
 * words (as on phones), and a ×.
 */
@Composable
fun Banner(
    title: String,
    detail: String?,
    onClose: (() -> Unit)?,
    modifier: Modifier = Modifier,
    action: Pair<String, () -> Unit>? = null,
    offer: Boolean = false,
    icon: List<String> = LucidePaths.TriangleAlert,
) {
    val c = LocalColors.current
    val shape = RoundedCornerShape(Radii.radiusSheet)
    val close = stringResource(R.string.notice_close)
    Row(
        modifier
            .fillMaxWidth()
            .drawBehind { drawShadowLayers(c.shadowIsland, Offset.Zero, size, Radii.radiusSheet.toPx()) }
            .background(c.island, shape)
            .padding(start = 10.dp, top = 10.dp, bottom = 10.dp, end = 6.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val tone = if (offer) c.primaryText else c.destructive
        Box(
            Modifier.size(ControlsTouch.control).background(tone.copy(alpha = 0.14f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Ico(icon, tone, size = 18.dp)
        }
        Column(Modifier.weight(1f).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            BasicText(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeights.fontSemibold)) { append(title) }
                    if (detail != null) withStyle(SpanStyle(color = c.mutedForeground)) { append(" $detail") }
                },
                Modifier.testTag("banner-title"),
                style = Type.row.copy(color = c.foreground),
            )
            if (action != null) {
                Button(
                    action.second,
                    Modifier.padding(bottom = 2.dp).testTag("banner-action"),
                    colors = ButtonDefaults.buttonColors(containerColor = c.primary, contentColor = c.onPrimary),
                ) { Text(action.first) }
            }
        }
        // (None: a banner that only its action puts away, the tour's.)
        if (onClose != null) {
            IconButton(onClick = onClose, modifier = Modifier.testTag("banner-close").semantics { contentDescription = close }) {
                Ico(LucidePaths.X, c.mutedForeground, size = 16.dp)
            }
        } else {
            Spacer(Modifier.width(6.dp))
        }
    }
}
