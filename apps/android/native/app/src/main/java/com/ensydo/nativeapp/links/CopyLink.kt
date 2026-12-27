package com.ensydo.nativeapp.links

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.ui.CardMenuEntry
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.MenuRow
import com.ensydo.nativeapp.ui.lucide.Link2

/** The server a link to share names: the account's; none for "Just this device" (the core's default). */
fun linkServer(session: Session?): String? = session?.takeUnless { it.local }?.server?.ifEmpty { null }

/** Puts [url] on the clipboard, as plain text. */
fun putOnClipboard(context: Context, url: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(url, url))
}

/** The task card's ⋯ → Copy link (the web's TaskMenu `copy_link`): the task's link, in whatever list it is then. */
// @feature:views.url-links
@Composable
fun copyLinkEntry(onCopy: () -> Unit) = CardMenuEntry("copy-link", stringResource(R.string.copy_link), LucidePaths.Link2, stays = true) { onCopy() }

/** The list's ⋯ → Copy link (the web's ListMenuItems): the list's link. */
// @feature:views.url-links
@Composable
internal fun CopyLinkRow(onCopy: () -> Unit) {
    MenuRow(LucidePaths.Link2, stringResource(R.string.copy_link), tag = "list-copy-link", onClick = onCopy)
}
