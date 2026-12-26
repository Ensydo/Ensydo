package com.ensydo.nativeapp.screens.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Choice
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PersonAvatar
import com.ensydo.nativeapp.ui.SecondaryButton
import com.ensydo.nativeapp.ui.SheetField
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.colorName
import com.ensydo.nativeapp.ui.lucide.Check
import com.ensydo.nativeapp.ui.tokens.TextSizes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Settings › Profile (the web's ProfilePage): the user's name, picture or letters and colour,
 * which the people they share lists with see, and the safety code those check them by. Signed
 * in only: the profile lives in the account's profile space, which the core makes after the
 * first sync (sharing's `syncProfile`) or when the name is first set.
 */
internal val profilePage: SettingsPage = { a ->
    val save = a.onProfile
    val synced = a.synced
    if (save != null && synced != null) item(key = "profile", contentType = "section") { ProfileSettings(synced.profile, save, hint = a.profileHint) }
    // With what the people they share with see: they check the user by it.
    a.safetyCode?.let { code -> item(key = "safety-code", contentType = "section") { code() } }
}

/** A change of the profile (sharing's `updateProfile`): [field] (`name`, `initials`, `color`, `avatar`) to [value], null for none. */
@Immutable
data class ProfileChange(val field: String, val value: String?) {
    /** The core's `updateProfile` event. */
    fun event(now: Long): JSONObject = JSONObject().put("feature", "sharing").put("event", "updateProfile").put("now", now)
        .put("changes", JSONObject().put(field, value ?: JSONObject.NULL))
}

/** The user's own profile as Settings shows it (the core's `profile`, `ownAvatar` and `profileColors`). */
@Immutable
data class OwnProfile(
    val name: String = "",
    /** The letters picked; empty: from the name. */
    val initials: String = "",
    /** The colour picked; empty: the default. */
    val color: String = "",
    /** The circle others see (its picture decoded with the screen, off the main thread). */
    val avatar: CardAssignee = CardAssignee("me", "", true, "", ""),
    /** Whether the profile shows a picture (else the letters). */
    val hasPicture: Boolean = false,
    /** The picture the user uploaded, kept while the letters show: Picture brings it back. */
    val ownAvatar: String? = null,
    /** The colours the letters can be on, after the default. */
    val colors: List<String> = emptyList(),
) {
    companion object {
        /** From the Settings screen's JSON; null while the user's profile isn't on this device. */
        fun parse(settings: JSONObject): OwnProfile? {
            val p = settings.optJSONObject("profile") ?: return null
            val avatar = p.getJSONObject("avatar")
            return OwnProfile(
                name = p.optString("name"),
                initials = p.optString("initials"),
                color = p.optString("color"),
                avatar = CardAssignee.of("me", p.optString("name"), true, avatar),
                hasPicture = !avatar.isNull("picture") && avatar.optString("picture").isNotEmpty(),
                ownAvatar = if (settings.isNull("ownAvatar")) null else settings.optString("ownAvatar").ifEmpty { null },
                colors = settings.optJSONArray("profileColors")?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty(),
            )
        }
    }
}

/**
 * ProfileSettings.svelte: the circle others see with Picture or Letters beside it, the name,
 * then the picture's Upload or Change, or the letters and their colour. Each saves as the web's
 * does: the name and the letters when the keyboard's Done is pressed or the field is left, a
 * colour or a picture at once. [profile] null: not on this device yet, so only the name shows,
 * off. The core trims what's typed, keeps the picture in the settings while the letters show,
 * and makes the profile when there's none. [hint]: the name's placeholder, the email's part
 * before the @, as the web's.
 */
// @feature:account.profile
@Composable
fun ProfileSettings(profile: OwnProfile?, onChange: (ProfileChange) -> Unit, modifier: Modifier = Modifier, hint: String? = null) {
    val focus = LocalFocusManager.current
    val c = LocalColors.current
    var name by remember(profile?.name) { mutableStateOf(profile?.name.orEmpty()) }
    var letters by remember(profile?.initials) { mutableStateOf(profile?.initials.orEmpty()) }
    // Picture without one only shows the upload until one is picked (the web's `chosen`).
    var chosen by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    val shows = if (profile?.hasPicture == true) "picture" else chosen ?: "letters"
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                val url = withContext(Dispatchers.Default) { AvatarPicture.shrink(context.contentResolver, uri) }
                failed = url == null
                if (url != null) onChange(ProfileChange("avatar", url))
            }
        }
    }
    fun saveName() {
        if (profile != null && name.trim() != profile.name) onChange(ProfileChange("name", name))
    }
    fun saveLetters() {
        if (profile != null && letters.trim().uppercase() != profile.initials) onChange(ProfileChange("initials", letters))
    }
    Group(null, modifier = modifier.testTag("profile-settings")) {
        if (profile != null) {
            Row(
                Modifier.fillMaxWidth().padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Box(Modifier.testTag("profile-avatar")) {
                    PersonAvatar(profile.avatar, 64.dp, Type.title.copy(fontSize = TextSizes.textXl, lineHeight = TextSizes.textXl))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Txt(stringResource(R.string.profile_shows), Type.rowSemibold, c.foreground)
                    val words = mapOf("picture" to stringResource(R.string.profile_shows_picture), "letters" to stringResource(R.string.profile_shows_letters))
                    Choice(listOf("picture", "letters"), shows, "profile-shows", { words.getValue(it) }) { v ->
                        chosen = v
                        failed = false
                        // Letters: the picture comes off (the core keeps it); Picture: the kept one goes back on.
                        if (v == "letters" && profile.hasPicture) onChange(ProfileChange("avatar", null))
                        if (v == "picture" && !profile.hasPicture && profile.ownAvatar != null) onChange(ProfileChange("avatar", profile.ownAvatar))
                    }
                }
            }
        }
        SheetField(
            stringResource(R.string.profile_name),
            name,
            { name = it.take(100) },
            "profile-name",
            ime = ImeAction.Done,
            capitals = KeyboardCapitalization.Words,
            modifier = Modifier.onFocusChanged { if (!it.hasFocus) saveName() },
            onDone = { focus.clearFocus() },
            inset = 12.dp,
            enabled = profile != null,
            placeholder = hint,
        )
        if (profile != null && shows == "picture") {
            SecondaryButton(
                stringResource(if (profile.hasPicture) R.string.profile_picture_change else R.string.profile_picture_upload),
                "profile-picture",
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            ) { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
            if (failed) {
                Txt(
                    stringResource(R.string.profile_picture_error),
                    Type.meta,
                    c.destructive,
                    Modifier.announced().padding(horizontal = 16.dp, vertical = 4.dp).testTag("profile-picture-error"),
                    maxLines = Int.MAX_VALUE,
                )
            }
        } else if (profile != null) {
            SheetField(
                stringResource(R.string.profile_letters),
                letters,
                { letters = it.take(2) },
                "profile-letters",
                ime = ImeAction.Done,
                capitals = KeyboardCapitalization.Characters,
                modifier = Modifier.onFocusChanged { if (!it.hasFocus) saveLetters() },
                onDone = { focus.clearFocus() },
                inset = 12.dp,
                placeholder = profile.avatar.letters.takeIf { profile.initials.isEmpty() },
            )
            Txt(stringResource(R.string.profile_letters_desc), Type.meta, c.mutedForeground, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), maxLines = Int.MAX_VALUE)
            ProfileColors(profile, onChange)
        }
    }
}

/** The letters' colour: Default, then the palette; the one picked ticked. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileColors(profile: OwnProfile, onChange: (ProfileChange) -> Unit) {
    val c = LocalColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Txt(stringResource(R.string.profile_color), Type.rowSemibold, c.foreground)
        FlowRow(
            Modifier.fillMaxWidth().testTag("profile-colors"),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ColorDot(stringResource(R.string.profile_color_default), profile.color.isEmpty(), "profile-color-default", c.primary.copy(alpha = 0.15f), c.primary) {
                if (profile.color.isNotEmpty()) onChange(ProfileChange("color", null))
            }
            profile.colors.forEach { color ->
                val tone = c.tintTone(color)
                ColorDot(colorName(color), profile.color == color, "profile-color-$color", tone.fill, tone.on) {
                    if (profile.color != color) onChange(ProfileChange("color", color))
                }
            }
        }
    }
}

/** A colour's round button, ticked when [on]. */
@Composable
private fun ColorDot(label: String, on: Boolean, tag: String, fill: Color, ink: Color, onClick: () -> Unit) {
    Box(
        Modifier
            .size(36.dp)
            .clip(CircleShape)
            .background(fill, CircleShape)
            .clickable(onClick = onClick)
            .testTag(tag)
            .semantics {
                contentDescription = label
                selected = on
            },
        contentAlignment = Alignment.Center,
    ) { if (on) Ico(LucidePaths.Check, ink, 16.dp) }
}
