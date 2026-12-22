package com.ensydo.nativeapp.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.ui.lucide.Users

/**
 * The heading of the lists shared with the user alone (the core's `shared` group, last in Browse),
 * as the web's: its Users icon, then "Shared with you", where an area's mark and name would be.
 * It has no page or menu of an area's.
 */
// @feature:views.shared-with-you
@Composable
fun SharedWithYouHeading(name: String) {
    val c = LocalColors.current
    Row(
        Modifier.fillMaxWidth().padding(top = 6.dp).height(36.dp).padding(start = BrowseEdge.START).testTag("area-shared"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(BrowseEdge.MARK), contentAlignment = Alignment.Center) {
            Ico(LucidePaths.Users, c.mutedForeground, 16.dp)
        }
        Spacer(Modifier.width(BrowseEdge.GAP))
        Txt(name, Type.rowSemibold, c.foreground)
    }
}
