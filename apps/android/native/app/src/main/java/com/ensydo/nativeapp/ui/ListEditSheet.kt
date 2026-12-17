package com.ensydo.nativeapp.ui

import android.content.res.Configuration
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R

/**
 * New list and Edit list (the web's ListEditor): the name, and for a new list whether it's a list
 * or a board. [name] is the list's name when editing, null for a new list. Icon and colour come
 * with the shared icon picker.
 */
// @feature:lists.create @feature:lists.edit
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListEditBody(name: String?, onSave: (name: String, board: Boolean) -> Unit) {
    val creating = name == null
    var text by rememberSaveable { mutableStateOf(name.orEmpty()) }
    var board by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.testTag(if (creating) "list-new" else "list-edit")) {
        SheetTitle(stringResource(if (creating) R.string.new_list else R.string.list_edit))
        SheetField(stringResource(R.string.name), text, { text = it }, tag = "list-name", ime = ImeAction.Done)
        if (creating) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                val kinds = listOf(false to R.string.layout_list, true to R.string.layout_board)
                kinds.forEachIndexed { i, (isBoard, label) ->
                    SegmentedButton(
                        selected = board == isBoard,
                        onClick = { board = isBoard },
                        shape = SegmentedButtonDefaults.itemShape(i, kinds.size),
                        modifier = Modifier.testTag(if (isBoard) "list-kind-board" else "list-kind-list"),
                    ) { Text(stringResource(label)) }
                }
            }
        }
        PrimaryButton(stringResource(if (creating) R.string.list_create else R.string.action_save), "list-save") {
            onSave(text, board)
        }
    }
}

@Preview(name = "Light", widthDp = 412, showBackground = true)
@Preview(name = "Dark", widthDp = 412, showBackground = true, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun ListEditBodyPreview() {
    EnsydoTheme { ListEditBody(null) { _, _ -> } }
}
