package com.ensydo.nativeapp.screens.settings

import android.os.SystemClock
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Group
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Rule
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.lucide.BookOpen
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Code
import com.ensydo.nativeapp.ui.lucide.ExternalLink
import com.ensydo.nativeapp.ui.lucide.Globe
import com.ensydo.nativeapp.ui.lucide.MonitorSmartphone
import com.ensydo.nativeapp.ui.lucide.Scale
import com.ensydo.nativeapp.ui.lucide.Star
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.ControlsTouch
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii

/** Where About's and Help's rows lead: a page of the website, the Play listing, or the licenses. */
enum class SettingsLink {
    Website,
    Guide,
    Source,
    Apps,
    Rate,
    Licenses,
}

/** Settings › About. */
internal val aboutPage: SettingsPage = { a -> about(a.version, a.onLink, a.onDeveloper) }

/**
 * Settings › About (AboutPage.svelte): Ensydo and its [version] first, where to find more (the
 * website, its guide, the source code, the apps, the Play listing), then the open-source licenses
 * on a page of their own. Not the web's "Built with" (the web's tools; this app's are among the
 * licenses). Five taps on the version show or hide Developer ([onDeveloper], VersionLabel.svelte).
 */
internal fun LazyListScope.about(version: String, onLink: (SettingsLink) -> Unit, onDeveloper: () -> Unit = {}) {
    item(key = "about-app", contentType = "about") {
        val c = LocalColors.current
        val developer by rememberUpdatedState(onDeveloper)
        val taps = remember { VersionTaps { developer() } }
        // @feature:settings.about
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp).testTag("about-app"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // The launcher icon: its background colour and foreground, as the web's icon.svg.
            val shape = RoundedCornerShape(Radii.radiusCard)
            Box(
                Modifier.size(64.dp).clip(shape).background(colorResource(R.color.ic_launcher_background)).border(1.dp, c.outline, shape),
            ) {
                Image(painterResource(R.drawable.ic_launcher_foreground_ensydo), null, Modifier.fillMaxSize())
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Txt("Ensydo", Type.sheetTitle, c.foreground)
                    Txt(version, Type.row, c.mutedForeground, Modifier.tap(role = null) { taps.tap(SystemClock.uptimeMillis()) }.testTag("about-version"))
                }
                Txt(stringResource(R.string.about_tagline), Type.row.copy(fontWeight = FontWeights.fontMedium), c.foreground, maxLines = 2)
                Txt(stringResource(R.string.about_lede), Type.row, c.mutedForeground, maxLines = 4)
            }
        }
    }
    item(key = "about-links", contentType = "group") {
        Group(null, modifier = Modifier.padding(bottom = 24.dp).testTag("about-links")) {
            // @feature:settings.about
            LinkRow(LucidePaths.Globe, stringResource(R.string.about_website), "ensydo.com", "about-website") { onLink(SettingsLink.Website) }
            Rule()
            // @feature:settings.about
            LinkRow(LucidePaths.BookOpen, stringResource(R.string.about_guide), "ensydo.com/guide", "about-guide") { onLink(SettingsLink.Guide) }
            Rule()
            // @feature:settings.about
            LinkRow(LucidePaths.Code, stringResource(R.string.about_source), stringResource(R.string.about_source_desc), "about-source") {
                onLink(SettingsLink.Source)
            }
            Rule()
            // The apps are on the website's download page (the web's Apps & devices went there).
            // @feature:settings.get-apps
            LinkRow(LucidePaths.MonitorSmartphone, stringResource(R.string.settings_get_apps), stringResource(R.string.settings_get_apps_desc), "settings-get-apps") {
                onLink(SettingsLink.Apps)
            }
            Rule()
            // @feature:settings.about
            LinkRow(LucidePaths.Star, stringResource(R.string.about_rate), "play.google.com", "about-rate") { onLink(SettingsLink.Rate) }
        }
    }
    item(key = "about-licenses", contentType = "group") {
        Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
            // @feature:settings.licenses
            LinkRow(
                LucidePaths.Scale,
                stringResource(R.string.about_licenses),
                stringResource(R.string.about_licenses_desc),
                "about-licenses-open",
                out = false,
            ) { onLink(SettingsLink.Licenses) }
        }
    }
}

/** Settings › Help. */
internal val helpPage: SettingsPage = { a -> help(a.synced, a.onSync, a.onResetTips, a.onLink) }

/**
 * Settings › Help (HelpPage.svelte), what this app has of it: the guide (the website's: this app
 * has no in-app guide or tour yet), whether tips show, and Show all tips again, both synced
 * ([synced]: they wait for the core).
 */
internal fun LazyListScope.help(synced: SettingsModel?, onSync: (String, Any) -> Unit, onResetTips: () -> Unit, onLink: (SettingsLink) -> Unit) {
    item(key = "help-guide", contentType = "group") {
        Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
            // @feature:settings.help
            LinkRow(LucidePaths.BookOpen, stringResource(R.string.about_guide), "ensydo.com/guide", "help-guide") { onLink(SettingsLink.Guide) }
        }
    }
    if (synced == null) return
    item(key = "help-tips", contentType = "group") {
        val c = LocalColors.current
        // Pressed: it says so until the page goes (the web's until Settings close).
        var reset by rememberSaveable { mutableStateOf(false) }
        Group(null, modifier = Modifier.padding(bottom = 24.dp)) {
            // @feature:settings.help
            SwitchRow(stringResource(R.string.settings_tips), synced.tips, "settings-tips", stringResource(R.string.settings_tips_desc)) {
                onSync("tips", it)
            }
            Rule()
            val label = stringResource(if (reset) R.string.settings_tips_reset_done else R.string.settings_tips_reset)
            Row(
                Modifier.fillMaxWidth().heightIn(min = ControlsTouch.control).padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Txt(label, Type.row, c.foreground, Modifier.weight(1f).testTag("settings-reset-tips-label"), maxLines = 2)
                // @feature:settings.tips-reset
                OutlinedButton(
                    onClick = {
                        reset = true
                        onResetTips()
                    },
                    enabled = !reset,
                    modifier = Modifier.testTag("settings-reset-tips"),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.foreground),
                ) { Txt(stringResource(R.string.tips_reset_go), Type.rowMedium, if (reset) c.mutedForeground else c.foreground) }
            }
        }
    }
}

/** A row that leads somewhere (AboutPage.svelte's `row`): icon, name, where, and ↗ ([out]) or ›. */
@Composable
private fun LinkRow(icon: List<String>, label: String, desc: String, tag: String, out: Boolean = true, onClick: () -> Unit) {
    val c = LocalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = ControlsTouch.control)
            .tap(onClick = onClick)
            .testTag(tag)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Ico(icon, c.mutedForeground, 18.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Txt(label, Type.rowMedium, c.foreground)
            Txt(desc, Type.meta, c.mutedForeground, maxLines = Int.MAX_VALUE)
        }
        Ico(if (out) LucidePaths.ExternalLink else LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
    }
}
