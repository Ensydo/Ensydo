package com.ensydo.nativeapp.screens.history

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Banner
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Eye
import org.json.JSONObject

/**
 * A list that may only be looked at now, with changes made here that couldn't go out (the core's
 * `Looked`): how many are in Drafts, which kinds aren't kept, whether something is back where it
 * was. [told] goes back to the core once the banner is closed.
 */
@Immutable
data class LookedNotice(val list: DraftList?, val kept: Int, val lost: List<String>, val back: Boolean, val told: String) {
    companion object {
        fun listOf(drafts: JSONObject): List<LookedNotice> {
            val a = drafts.optJSONArray("looked") ?: return emptyList()
            return List(a.length()) { i ->
                val l = a.getJSONObject(i)
                val lost = l.optJSONArray("lost")
                LookedNotice(
                    list = l.optJSONObject("list")?.let { DraftList(it.optBoolean("inbox"), it.optString("name")) },
                    kept = l.optInt("kept"),
                    lost = List(lost?.length() ?: 0) { lost!!.getString(it) },
                    back = l.optBoolean("back"),
                    told = l.getJSONObject("told").toString(),
                )
            }
        }

        fun toldEvent(told: String, at: Long): JSONObject =
            AppViewModel.event("history", "lookOnlyTold").put("now", at).put("told", JSONObject(told))
    }
}

/** The banner's list and what its two buttons do. */
@Immutable
data class LookedView(val notice: LookedNotice, val onShow: () -> Unit, val onClose: () -> Unit)

/** The banner a page shows under its title; null: none. */
val LocalLookedNotice = compositionLocalOf<LookedView?> { null }

/** Says what became of changes that couldn't go out (the web's `lookOnlyNotice`), until it's closed. */
// @feature:share.look-only
@Composable
fun LookedBanner(view: LookedView, modifier: Modifier = Modifier) {
    val n = view.notice
    val lost = n.lost.map {
        stringResource(
            when (it) {
                "routines" -> R.string.look_only_routines
                "checkins" -> R.string.look_only_checkins
                "sections" -> R.string.look_only_sections
                "list" -> R.string.look_only_list
                else -> R.string.look_only_other
            },
        )
    }
    val detail = listOfNotNull(
        if (n.kept > 0) pluralStringResource(R.plurals.look_only_kept, n.kept, n.kept) else null,
        if (lost.isEmpty()) null else stringResource(R.string.look_only_lost, android.icu.text.ListFormatter.getInstance(LocalConfiguration.current.locales[0]).format(lost)),
        if (n.back) stringResource(R.string.look_only_back) else null,
    )
    val name = if (n.list?.inbox == true) stringResource(R.string.list_inbox) else n.list?.name?.ifEmpty { null } ?: stringResource(R.string.untitled)
    Banner(
        stringResource(R.string.look_only_now, name),
        detail.joinToString(" ").ifEmpty { null },
        onClose = view.onClose,
        modifier = modifier.testTag("looked-notice"),
        action = if (n.kept > 0) stringResource(R.string.look_only_show) to { view.onClose(); view.onShow() } else null,
        // (Nothing went wrong.)
        offer = true,
        icon = LucidePaths.Eye,
    )
}
