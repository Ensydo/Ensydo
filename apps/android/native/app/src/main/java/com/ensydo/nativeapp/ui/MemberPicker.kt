package com.ensydo.nativeapp.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.members.AssigneesModel
import com.ensydo.nativeapp.screens.rememberCoreScreen
import com.ensydo.nativeapp.ui.lucide.User
import com.ensydo.nativeapp.ui.lucide.UserRoundX
import com.ensydo.nativeapp.ui.tokens.TextSizes

/**
 * The member picker (wACw0oRv; the web's Assign menu): the members of list [list] (the core's
 * members screen, its `assignees`), each with their avatar, the one [current] ticked, then
 * Unassign. A pick sends [onAssign] (null: unassign) and closes it. Used by the bulk bar for the
 * selection and by a task's card for its task.
 */
// @feature:tasks.assign
@Composable
fun MemberPicker(
    screens: ScreenSource,
    list: String,
    visible: Boolean,
    onDismiss: () -> Unit,
    onAssign: (String?) -> Unit,
    current: String? = null,
) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss) {
        SheetForm {
            val model by rememberCoreScreen(screens, AssigneesModel.key(list), "members", AssigneesModel::parse)
            val c = LocalColors.current
            val untitled = stringResource(R.string.untitled)
            val agent = stringResource(R.string.agents_unnamed)
            SheetTitle(stringResource(R.string.assign))
            for ((p, isAgent) in model?.people.orEmpty()) {
                val name = p.name.ifEmpty { if (isAgent) agent else untitled }
                SheetRow(if (p.you) stringResource(R.string.assignee_you, name) else name, "assign-" + p.id, checked = p.id == current, onClick = {
                    onDismiss()
                    onAssign(p.id)
                }) { PersonAvatar(p, 22.dp) }
            }
            HorizontalDivider(color = c.border)
            SheetRow(stringResource(R.string.unassign), "unassign", onClick = {
                onDismiss()
                onAssign(null)
            }) { Ico(LucidePaths.UserRoundX, c.mutedForeground, 18.dp) }
            Spacer(Modifier.size(8.dp))
        }
    }
}

/** `MemberAvatar.svelte`: the picture, else the letters (in [letters], larger on a large circle) on their colour, else the person glyph. */
@Composable
fun PersonAvatar(a: CardAssignee, size: Dp, letters: TextStyle = Type.label.copy(fontSize = TextSizes.textTiny, lineHeight = TextSizes.textTiny)) {
    val c = LocalColors.current
    val m = Modifier.size(size).clip(CircleShape)
    val picture = a.picture
    when {
        picture != null -> Image(picture, null, m, contentScale = ContentScale.Crop)
        a.letters.isNotEmpty() -> {
            val tone = c.tintTone(a.color)
            Box(m.background(tone.fill), contentAlignment = Alignment.Center) {
                Txt(a.letters, letters, tone.onText)
            }
        }
        else -> Box(m.background(c.fillQuiet), contentAlignment = Alignment.Center) { Ico(LucidePaths.User, c.mutedForeground, size * 0.6f) }
    }
}
