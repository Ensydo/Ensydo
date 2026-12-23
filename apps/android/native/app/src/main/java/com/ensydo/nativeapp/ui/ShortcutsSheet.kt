package com.ensydo.nativeapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.tokens.Radii

/**
 * The overview of the keyboard shortcuts (`?`, the web's ShortcutsDialog): the stock sheet with
 * [KeyMap.overview]'s groups, each row its words and its keys. Rows apart by space, no lines.
 */
// @feature:keys.shortcuts-dialog
@Composable
fun ShortcutsSheet(visible: Boolean, onDismiss: () -> Unit, groups: List<KeyGroup> = KeyMap.overview) {
    EnsydoSheet(visible = visible, onDismiss = onDismiss, half = true) {
        val c = LocalColors.current
        SheetTitle(stringResource(R.string.shortcuts_title))
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 24.dp)
                .testTag("shortcuts"),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            for (g in groups) {
                Column {
                    Txt(stringResource(g.title), Type.label, c.mutedForeground, Modifier.padding(bottom = 4.dp).semantics { heading() })
                    val del = stringResource(R.string.key_delete)
                    for (r in g.rows) ShortcutRow(stringResource(r.label), r.keys.map { if (it == KeyMap.DEL) del else it })
                }
            }
        }
    }
}

/** A row: its words, and its keys as caps (read out as "Ctrl K"). */
@Composable
private fun ShortcutRow(label: String, keys: List<String>) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 36.dp)
            .clearAndSetSemantics { contentDescription = "$label: ${keys.joinToString(" ")}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Txt(label, Type.body, c.foreground, Modifier.weight(1f), maxLines = 3)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (k in keys) {
                Box(
                    Modifier
                        .heightIn(min = 20.dp)
                        .widthIn(min = 20.dp)
                        .background(c.muted, RoundedCornerShape(Radii.radiusSm))
                        .padding(horizontal = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Txt(k, Type.label, c.mutedForeground, align = TextAlign.Center)
                }
            }
        }
    }
}
