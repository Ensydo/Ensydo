package com.ensydo.nativeapp.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.SheetField

/**
 * Settings › Profile (the web's ProfilePage): the user's name, which the people they share lists
 * with see, and the safety code those check them by. Signed in only: the profile lives in the account's profile space. The picture, the
 * letters and the colour aren't on this app yet.
 */
internal val profilePage: SettingsPage = { a ->
    val save = a.onProfileName
    val synced = a.synced
    if (save != null && synced != null) item(key = "profile", contentType = "section") { ProfileName(synced.profileName, save, hint = a.profileHint) }
    // With what the people they share with see: they check the user by it.
    a.safetyCode?.let { code -> item(key = "safety-code", contentType = "section") { code() } }
}

/**
 * The name (ProfileSettings.svelte's field): saved when the keyboard's Done is pressed or the
 * field is left, as the web saves it on blur; empty clears it. The core trims it. [saved] null:
 * no profile on this device, so the field is off. The web makes the profile (and a sync brings it
 * here); the core and Android don't make one yet, so an account only used on Android has none.
 * [hint]: the placeholder, the email's part before the @, as the web's.
 */
// @feature:account.profile
@Composable
fun ProfileName(saved: String?, onSave: (String) -> Unit, modifier: Modifier = Modifier, hint: String? = null) {
    val focus = LocalFocusManager.current
    var name by remember(saved) { mutableStateOf(saved.orEmpty()) }
    fun save() {
        if (saved != null && name.trim() != saved) onSave(name)
    }
    Group(null, modifier = modifier.testTag("profile-settings")) {
        SheetField(
            stringResource(R.string.profile_name),
            name,
            { name = it.take(100) },
            "profile-name",
            ime = ImeAction.Done,
            modifier = Modifier.onFocusChanged { if (!it.hasFocus) save() },
            onDone = { focus.clearFocus() },
            inset = 12.dp,
            enabled = saved != null,
            placeholder = hint,
            capitals = KeyboardCapitalization.Words,
        )
    }
}
