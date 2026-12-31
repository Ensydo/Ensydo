package com.ensydo.nativeapp.screens.share

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.TextButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.ChevronDown
import com.ensydo.nativeapp.ui.lucide.Eye
import com.ensydo.nativeapp.ui.lucide.Pencil

/** The core's code for a server that can't hold people who only look: nobody was invited. */
internal const val LOOK_UNSUPPORTED = "look_only_unsupported"

/** The core's `SpaceRole` for someone who only [looks] at a list, or can change it. */
internal fun roleOf(looks: Boolean): String = if (looks) "viewer" else "editor"

/** "Can look" or "Can change". */
@Composable
internal fun roleName(looks: Boolean): String = stringResource(if (looks) R.string.share_can_look else R.string.share_member)

/** The two entries that say what someone may do in the list, the one they have now checked ([looks]); [onRole] hears the other. */
// @feature:share.look-only
@Composable
internal fun RoleItems(looks: Boolean, onRole: (Boolean) -> Unit) {
    EnsydoMenuItem(roleName(false), "role-editor", icon = LucidePaths.Pencil, picked = !looks) { if (looks) onRole(false) }
    EnsydoMenuItem(roleName(true), "role-viewer", icon = LucidePaths.Eye, picked = looks) { if (!looks) onRole(true) }
}

/**
 * What someone ([who], for screen readers) may do in a shared list, in [words], opening [menu]
 * (ShareRoleMenu.svelte): the choice ([RoleItems]) and what else can be done about them.
 */
@Composable
internal fun RolePill(
    words: String,
    who: String,
    enabled: Boolean,
    menu: Boolean,
    onMenu: (Boolean) -> Unit,
    tag: String,
    menuTag: String = "$tag-menu",
    label: String = stringResource(R.string.share_role_label, who, words),
    content: @Composable () -> Unit,
) {
    val c = LocalColors.current
    Box {
        TextButton(
            onClick = { onMenu(true) },
            enabled = enabled,
            contentPadding = PaddingValues(horizontal = 8.dp),
            modifier = Modifier.semantics { contentDescription = label }.testTag(tag),
        ) {
            Text(words, color = c.mutedForeground)
            Spacer(Modifier.width(2.dp))
            Ico(LucidePaths.ChevronDown, c.mutedForeground, 14.dp)
        }
        EnsydoMenu(menu, { onMenu(false) }, Modifier.testTag(menuTag)) { content() }
    }
}

/** What whoever is added next may do, under the address field, said in full (ShareDialog.svelte `share-adding`). [area]: an area's words. */
// @feature:share.look-only
@Composable
internal fun AddingRole(looks: Boolean, area: Boolean, enabled: Boolean, onRole: (Boolean) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val now = roleName(looks)
    Column(Modifier.fillMaxWidth().testTag("share-adding"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        RolePill(now, "", enabled, menu, { menu = it }, "share-adding-role", label = stringResource(R.string.share_adding_label, now)) { RoleItems(looks, onRole) }
        val means = when {
            looks -> if (area) R.string.share_area_look_desc else R.string.share_look_desc
            else -> if (area) R.string.share_area_change_desc else R.string.share_change_desc
        }
        Txt(stringResource(means), Type.xs, LocalColors.current.mutedForeground, Modifier.padding(horizontal = 8.dp).testTag("share-adding-means"), maxLines = Int.MAX_VALUE)
    }
}
