package com.ensydo.nativeapp.ui.account

import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.ui.semantics.contentDescription
import com.ensydo.nativeapp.ui.TextButton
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.SheetTitle
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.EnsydoTokens
import kotlinx.coroutines.launch
import uniffi.ensydo_core_uniffi.DeviceLink
import uniffi.ensydo_core_uniffi.ScannedLink

/**
 * A device link this phone was opened with (the core's `device_link`): asking before the master
 * key goes to the device that showed it, then how it went. The secret stays out of `toString`.
 */
@Immutable
data class DeviceLinkAsk(
    /** The server the link is on: only this account's own takes the key. */
    val server: String,
    val id: String,
    val keyHash: String,
    val secret: String?,
    val busy: Boolean = false,
    val result: LinkResult? = null,
    /** This ask's own: the same link opened again is another ask (a queued approval is this one's only). */
    val token: Long = nextToken.incrementAndGet(),
) {
    override fun toString() = "DeviceLinkAsk(busy=$busy, result=$result)"

    private companion object {
        val nextToken = java.util.concurrent.atomic.AtomicLong()
    }
}

/**
 * The ask for a device link the app was opened with ([link]), as the core read it for this
 * account's server ([scan]; null while signed out): for another server it says so at once (its
 * secret dropped), else it asks.
 */
internal fun openedLinkAsk(link: DeviceLink, scan: ScannedLink?): DeviceLinkAsk =
    if (scan is ScannedLink.OtherServer) {
        DeviceLinkAsk(link.server, link.id, link.keyHash, null, result = LinkResult.Wrong)
    } else {
        DeviceLinkAsk(link.server, link.id, link.keyHash, link.secret)
    }

/**
 * How handing the key over went (the web's `link_done`, `link_gone`, `settings_offline`;
 * `link_other_server_short` for a link on another server than this account's, whose device can't
 * be one of its own;
 * `link_locked` while this device is locked itself).
 */
enum class LinkResult { Done, Gone, Failed, Wrong, Locked }

/** A QR code's modules, row by row (the core's `qr_code`); never changed once made. */
@Immutable
class Qr(val size: Int, val dark: BooleanArray)

/** Where this phone's own link is: asked for, waiting for the other device, or not answered. */
enum class LinkPhase { Asking, Waiting, Expired, Wrong, Failed }

/**
 * This phone asks an unlocked device to unlock it (the web's DeviceLinkPanel): the link and its
 * QR code once the core made them. The link holds its secret: out of `toString`.
 */
@Immutable
data class LinkShown(val phase: LinkPhase = LinkPhase.Asking, val url: String? = null, val qr: Qr? = null) {
    override fun toString() = "LinkShown($phase)"
}

/**
 * "Unlock another device?" (the web's DeviceLinkDialog): only an explicit yes hands the master key
 * over; then what happened, until Done.
 */
// @feature:account.unlock-other-device
@Composable
internal fun DeviceLinkAskDialog(ask: DeviceLinkAsk, onApprove: () -> Unit, onDone: () -> Unit) {
    val c = LocalColors.current
    val result = ask.result
    AlertDialog(
        onDismissRequest = { if (!ask.busy) onDone() },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("device-link-ask"),
        shape = RoundedCornerShape(EnsydoTokens.radius.card),
        containerColor = c.popover,
        titleContentColor = c.foreground,
        textContentColor = c.mutedForeground,
        title = if (result == null) ({ Text(stringResource(R.string.link_ask_title)) }) else null,
        text = {
            Text(
                when (result) {
                    // Said plainly: which server the code is for (an App Link is always the default one's).
                    LinkResult.Wrong -> stringResource(R.string.link_other_server_short, ask.server.substringAfter("://"))
                    else -> stringResource(
                        when (result) {
                            null -> R.string.link_ask_desc
                            LinkResult.Done -> R.string.link_done
                            LinkResult.Gone -> R.string.link_gone
                            LinkResult.Locked -> R.string.link_locked
                            else -> R.string.settings_offline
                        },
                    )
                },
                modifier = Modifier.testTag("device-link-text"),
            )
        },
        confirmButton = {
            if (result == null) {
                TextButton(onClick = onApprove, enabled = !ask.busy, modifier = Modifier.testTag("device-link-ok")) {
                    Text(stringResource(R.string.link_ask_ok), color = c.foreground)
                }
            } else {
                TextButton(onClick = onDone, modifier = Modifier.testTag("device-link-done")) {
                    Text(stringResource(R.string.action_done), color = c.foreground)
                }
            }
        },
        dismissButton = if (result == null) ({
            TextButton(onClick = onDone, enabled = !ask.busy, modifier = Modifier.testTag("device-link-cancel")) {
                Text(stringResource(R.string.action_cancel), color = c.mutedForeground)
            }
        }) else null,
    )
}

/** What [DeviceLinkBody] can do: a new code, and back to the recovery key. */
@Immutable
class DeviceLinkActions(val onNew: () -> Unit = {}, val onBack: () -> Unit = {})

/**
 * This phone waits for an unlocked device (the web's DeviceLinkPanel on the unlock screen): the
 * QR code to scan, dark on white in both themes, and its link to copy (marked sensitive: it holds
 * the secret). Its sheet is kept out of screenshots while it's shown (App.kt, `secure`).
 */
// @feature:account.unlock-other-device
@Composable
internal fun ColumnScope.DeviceLinkBody(shown: LinkShown, actions: DeviceLinkActions) {
    val c = LocalColors.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember(shown.url) { mutableStateOf(false) }
    SheetTitle(stringResource(R.string.link_title))
    Txt(stringResource(R.string.link_desc), Type.body, c.mutedForeground, Modifier.padding(horizontal = 20.dp, vertical = 4.dp), maxLines = 5)
    when (shown.phase) {
        LinkPhase.Asking, LinkPhase.Waiting -> {
            QrBox(shown.qr, Modifier.align(Alignment.CenterHorizontally))
            Txt(
                stringResource(R.string.link_waiting),
                Type.xs,
                c.mutedForeground,
                Modifier.align(Alignment.CenterHorizontally).padding(4.dp).testTag("device-link-waiting"),
                maxLines = atLarge(),
                align = TextAlign.Center,
            )
            val url = shown.url
            Txt(
                stringResource(if (copied) R.string.link_copied else R.string.link_copy),
                Type.row,
                // Neutral: colour is kept for what means something (an error).
                if (url != null) c.foreground else c.mutedForeground,
                Modifier
                    .align(Alignment.CenterHorizontally)
                    .padding(8.dp)
                    .tap(enabled = url != null) {
                        url ?: return@tap
                        val clip = ClipData.newPlainText("", url).apply {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                            }
                        }
                        scope.launch {
                            clipboard.setClipEntry(ClipEntry(clip))
                            copied = true
                        }
                    }
                    .testTag("device-link-copy"),
            )
        }
        LinkPhase.Expired, LinkPhase.Wrong, LinkPhase.Failed -> {
            Txt(
                stringResource(
                    when (shown.phase) {
                        LinkPhase.Expired -> R.string.link_expired
                        LinkPhase.Wrong -> R.string.link_wrong
                        else -> R.string.settings_offline
                    },
                ),
                Type.body,
                // Red only for a link that isn't this account's; an expired code or offline isn't wrong.
                if (shown.phase == LinkPhase.Wrong) c.destructive else c.foreground,
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp).announced().testTag("device-link-status"),
                maxLines = 3,
            )
            PrimaryButton(stringResource(R.string.link_new), "device-link-new", onClick = actions.onNew)
        }
    }
    Txt(
        stringResource(R.string.action_back),
        Type.row,
        c.mutedForeground,
        Modifier.align(Alignment.CenterHorizontally).padding(8.dp).tap(onClick = actions.onBack).testTag("device-link-back"),
    )
    Spacer(Modifier.height(8.dp))
}

/** The QR code's modules on white, with a two-module quiet zone (uqr's `border: 2`). */
@Composable
private fun QrBox(qr: Qr?, modifier: Modifier) {
    val c = LocalColors.current
    val said = stringResource(R.string.link_qr)
    Canvas(
        modifier
            .padding(vertical = 8.dp)
            .width(224.dp)
            .aspectRatio(1f)
            .clip(RoundedCornerShape(EnsydoTokens.radius.surface))
            .background(c.qrLight)
            .semantics { contentDescription = said }
            .testTag("device-link-qr"),
    ) {
        qr ?: return@Canvas
        val cells = qr.size + 4
        val cell = size.width / cells
        for (y in 0 until qr.size) {
            for (x in 0 until qr.size) {
                if (qr.dark[y * qr.size + x]) {
                    drawRect(c.qrDark, Offset((x + 2) * cell, (y + 2) * cell), Size(cell + 0.5f, cell + 0.5f))
                }
            }
        }
    }
}
