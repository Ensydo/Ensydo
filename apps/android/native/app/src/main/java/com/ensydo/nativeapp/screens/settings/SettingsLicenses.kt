package com.ensydo.nativeapp.screens.settings

import android.content.res.Resources
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PageHead
import com.ensydo.nativeapp.ui.PageHeadRow
import com.ensydo.nativeapp.ui.Type
import com.mikepenz.aboutlibraries.Libs
import com.mikepenz.aboutlibraries.ui.compose.LibraryDefaults
import com.mikepenz.aboutlibraries.ui.compose.m3.LibrariesContainer
import com.mikepenz.aboutlibraries.ui.compose.m3.chipColors
import com.mikepenz.aboutlibraries.ui.compose.m3.libraryColors
import com.ensydo.nativeapp.ui.lucide.Scale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Settings › About › Open-source licenses (the web's OpenSource.svelte `licenses`): every library
 * the app ships, with its version and license, read off the main thread ([shippedLibraries]).
 */
@Composable
fun LicensesScreen(ui: Chrome, onBack: () -> Unit) {
    val resources = LocalContext.current.resources
    val libs by produceState<Libs?>(null, resources) { value = withContext(Dispatchers.IO) { shippedLibraries(resources) } }
    LicensesContent(libs, ui, onBack)
}

/**
 * One list, as the web's: the Java and Kotlin libraries AboutLibraries' Gradle plugin writes into
 * each build (`res/raw/aboutlibraries.json`), and the Rust core's crates and the npm packages in
 * the assets (`res/raw/bundled_libraries.json`, `pnpm licenses:android`).
 */
internal fun shippedLibraries(resources: Resources): Libs {
    fun read(id: Int) = resources.openRawResource(id).bufferedReader().use { it.readText() }
    return mergedLibraries(read(R.raw.aboutlibraries)) { read(R.raw.bundled_libraries) }
}

/** [java] with [bundled]'s libraries, both in AboutLibraries' format; [java]'s alone when [bundled] can't be read. */
internal fun mergedLibraries(java: String, bundled: () -> String): Libs = runCatching {
    val all = JSONObject(java)
    val more = JSONObject(bundled())
    val libraries = all.getJSONArray("libraries")
    more.getJSONArray("libraries").let { for (i in 0 until it.length()) libraries.put(it.get(i)) }
    val licenses = all.getJSONObject("licenses")
    more.getJSONObject("licenses").let { for (key in it.keys()) licenses.put(key, it.get(key)) }
    Libs.Builder().withJson(all.toString()).build()
}.getOrElse { Libs.Builder().withJson(java).build() }

/**
 * The page: its name, back to About, and [libs] (`null` while it's read) in AboutLibraries' stock
 * Material 3 list, coloured from the tokens; a tap on one shows its license's text.
 */
@Composable
fun LicensesContent(libs: Libs?, ui: Chrome, onBack: () -> Unit) {
    val c = LocalColors.current
    val status = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val nav = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    // @feature:settings.licenses
    LibrariesContainer(
        libraries = libs,
        modifier = Modifier.fillMaxSize().testTag(Route.Licenses.tag),
        contentPadding = PaddingValues(top = status, bottom = 24.dp + nav),
        colors = LibraryDefaults.libraryColors(
            libraryBackgroundColor = c.background,
            libraryContentColor = c.foreground,
            versionChipColors = LibraryDefaults.chipColors(containerColor = c.background, contentColor = c.mutedForeground),
            licenseChipColors = LibraryDefaults.chipColors(containerColor = c.fillQuiet, contentColor = c.foreground),
            dialogBackgroundColor = c.taskCard,
            dialogContentColor = c.foreground,
            dialogConfirmButtonColor = c.primaryText,
        ),
        // The app's type (AboutLibraries' own is M3's, larger and in its font).
        textStyles = LibraryDefaults.libraryTextStyles(
            nameTextStyle = Type.rowMedium,
            versionTextStyle = Type.meta,
            authorTextStyle = Type.meta,
            descriptionTextStyle = Type.meta,
            fundingTextStyle = Type.meta,
            licensesTextStyle = Type.meta,
        ),
        header = {
            item(key = "licenses-title", contentType = "title") {
                PageHeadRow(PageHead(stringResource(R.string.about_licenses), LucidePaths.Scale, LocalColors.current.foreground), ui, "licenses-title")
            }
            backToSettings(onBack, R.string.settings_about)
        },
        licenseDialogConfirmText = stringResource(R.string.settings_close),
    )
}
