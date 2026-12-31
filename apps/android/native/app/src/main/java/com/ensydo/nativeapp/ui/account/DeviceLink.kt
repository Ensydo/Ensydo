package com.ensydo.nativeapp.ui.account

import android.content.ClipData
import android.content.ClipDescription
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.semantics.contentDescription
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.AuthPage
import com.ensydo.nativeapp.ui.PAGE_INSET
import com.ensydo.nativeapp.ui.PagePrimary
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.ConfirmSheet
import com.ensydo.nativeapp.ui.EnsydoTokens
import com.ensydo.nativeapp.ui.FieldGroup
import com.ensydo.nativeapp.ui.TextAction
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
    val result = ask.result
    ConfirmSheet(
        tag = "device-link",
        title = if (result == null) stringResource(R.string.link_ask_title) else null,
        text = when (result) {
            null -> stringResource(R.string.link_ask_desc)
            // Said plainly: which server the code is for (an App Link is always the default one's).
            LinkResult.Wrong -> stringResource(R.string.link_other_server_short, ask.server.substringAfter("://"))
            LinkResult.Done -> stringResource(R.string.link_done)
            LinkResult.Gone -> stringResource(R.string.link_gone)
            LinkResult.Locked -> stringResource(R.string.link_locked)
            else -> stringResource(R.string.settings_offline)
        },
        action = if (result == null) stringResource(R.string.link_ask_ok) else null,
        yes = "device-link-ok",
        destructive = false,
        cancel = stringResource(if (result == null) R.string.action_cancel else R.string.action_done),
        no = if (result == null) "device-link-cancel" else "device-link-done",
        dialog = "device-link-ask",
        busy = ask.busy,
        onConfirm = onApprove,
        onCancel = onDone,
    )
}

/** What [DeviceLinkBody] can do: a new code, and back to the recovery key. */
@Immutable
class DeviceLinkActions(val onNew: () -> Unit = {}, val onBack: () -> Unit = {})

/**
 * This phone waits for an unlocked device (the web's DeviceLinkPanel on the unlock screen): the
 * QR code to scan, dark on white in both themes, and its link to copy (marked sensitive: it holds
 * the secret). The page is kept out of screenshots (SignInPages).
 */
// @feature:account.unlock-other-device
@Composable
internal fun DeviceLinkBody(shown: LinkShown, actions: DeviceLinkActions) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember(shown.url) { mutableStateOf(false) }
    AuthPage(
        stringResource(R.string.link_title),
        "device-link-page",
        actions.onBack,
        backTag = "device-link-back",
        sub = stringResource(R.string.link_desc),
        foot = {
            if (shown.phase != LinkPhase.Asking && shown.phase != LinkPhase.Waiting) PagePrimary(stringResource(R.string.link_new), "device-link-new", onClick = actions.onNew)
        },
    ) {
        val c = LocalColors.current
        when (shown.phase) {
            LinkPhase.Asking, LinkPhase.Waiting -> {
                val url = shown.url
                FieldGroup {
                    QrBox(shown.qr, Modifier.align(Alignment.CenterHorizontally))
                    Txt(
                        stringResource(R.string.link_waiting),
                        Type.meta,
                        c.mutedForeground,
                        Modifier.align(Alignment.CenterHorizontally).testTag("device-link-waiting"),
                        maxLines = atLarge(),
                        align = TextAlign.Center,
                    )
                    TextAction(
                        stringResource(if (copied) R.string.link_copied else R.string.link_copy),
                        "device-link-copy",
                        Modifier.align(Alignment.CenterHorizontally),
                        enabled = url != null,
                        // Neutral: colour is kept for what means something (an error).
                        color = if (url != null) c.foreground else c.mutedForeground,
                    ) {
                        url ?: return@TextAction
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
                }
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
                    Modifier.padding(horizontal = PAGE_INSET, vertical = 8.dp).announced().testTag("device-link-status"),
                    maxLines = 3,
                )
            }
        }
    }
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
