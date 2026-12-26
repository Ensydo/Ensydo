package com.ensydo.nativeapp.screens.onboarding

import androidx.annotation.VisibleForTesting
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.VectorPath
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.graphics.vector.toPath
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.ensydo.nativeapp.KeptMove
import com.ensydo.nativeapp.LeftAccount
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.HttpResponse
import com.ensydo.nativeapp.ui.Ease
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalTasksDeleteDialog
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.Ok
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.announced
import com.ensydo.nativeapp.ui.atLarge
import com.ensydo.nativeapp.ui.lucide.ShieldCheck
import com.ensydo.nativeapp.ui.tap
import com.ensydo.nativeapp.ui.tokens.FontWeights
import com.ensydo.nativeapp.ui.tokens.Radii
import com.ensydo.nativeapp.ui.tokens.TextSizes
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/** The start screen's taps. */
class StartActions(
    /** Get started: a profile on this device only. */
    val onStart: () -> Unit,
    /** Sync my devices: an account on the server, created in the sign-in sheet. */
    val onSync: () -> Unit,
    /** Log in to an account another device set up. */
    val onLogin: () -> Unit,
    /** Restore from backup: a local profile made from a backup file (backup.restore). */
    val onRestore: () -> Unit = {},
    /** The profile kept here, opened as its store holds it ([KeptMove.open]). */
    val onOpenAsItIs: () -> Unit = {},
    /** The kept move that can't be read deleted, once the word was typed. */
    val onDeleteKept: () -> Unit = {},
    /** The tasks this phone has lost the key to (app.lost-key). */
    val onLost: () -> Unit = {},
)

/**
 * The first screen without an account, the web's (StartScreen.svelte in AuthFrame's `hero`): the
 * app's icon, its name large and bold and the tagline in ink on two lines, centred in the space
 * above the buttons; the buttons at the bottom, in reach of a thumb; the mark blind-stamped into
 * the top right corner, partly off the screen. [local]: Get started (this device only) is the big
 * button, a line under it says it's free, with every feature, private here, and the ways with an
 * account are a row of quiet links, Sync my devices · Log in; without it (behind the developer
 * switch, VGdZPQAR) Sync my devices is the big button, Log in the link under it. [accounts]: the
 * ways with an account are offered (over a local profile kept here too: its tasks leave its store
 * first; not over a kept move that can't be read). [ways]: which ways with an account the server offers ([StartWays], the web's rule); null
 * while that isn't decided yet: their place is kept empty, so nothing moves when they appear.
 * [kept]: a local profile is kept here (its tasks from before): Get started says Continue, as the
 * web's does after leaving one. [playTick]: the icon's tick draws in ([StartMark], once a start).
 * [busy]: a start was tapped (a moment). [error]: why the last start didn't open. [keptMove]: a
 * Start syncing's kept move that can't be read: said, with its Delete (only when it never will be
 * read, or its store is another's) and, for the profile kept here, opening it as it is.
 * Restore from backup, the quietest link at the foot, makes a local profile from a backup file
 * (with Get started; not over a profile kept here, whose Settings restore into it, nor while
 * Start syncing keeps a profile's tasks aside: [restore]). [lost]: there are tasks here this
 * phone can't open, whose page a link of the same kind opens.
 */
// @feature:onboarding.start-choice
@Composable
fun StartScreen(busy: Boolean, error: String?, actions: StartActions, local: Boolean = true, accounts: Boolean = true, ways: StartWays? = StartWays.SyncAndLogIn, kept: Boolean = false, playTick: Boolean = false, keptMove: KeptMove? = null, restore: Boolean = true, lost: Boolean = false, left: LeftAccount? = null, keptAside: Boolean = false) {
    val c = LocalColors.current
    var deleting by rememberSaveable { mutableStateOf(false) }
    if (deleting) {
        LocalTasksDeleteDialog(
            onDelete = {
                deleting = false
                actions.onDeleteKept()
            },
            onCancel = { deleting = false },
        )
    }
    BoxWithConstraints(Modifier.fillMaxSize().background(c.background).testTag("start-screen")) {
        // The web's on phones: Engraving at 240 px, 64 px past the right edge and 40 px above the top.
        Engraving(Modifier.align(Alignment.TopEnd).offset(x = 64.dp, y = (-40).dp).requiredSize(240.dp))
        // A large font can need more than the screen: then it scrolls, as the web's page does.
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight)
                .align(Alignment.TopCenter)
                .widthIn(max = 416.dp)
                .fillMaxWidth()
                // AuthFrame on phones: the system bars' insets, at least 24 dp at the sides, 20 dp at the foot.
                .windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets(left = 24.dp, right = 24.dp, bottom = 20.dp))),
        ) {
            // The frame's bar (Back on the other screens before the app): the hero starts below it.
            Spacer(Modifier.height(56.dp))
            Column(
                Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                StartMark(Modifier.size(84.dp), playTick)
                Spacer(Modifier.height(14.dp))
                Txt("Ensydo", HERO_NAME, c.foreground, Modifier.semantics { heading() }, align = TextAlign.Center)
                Spacer(Modifier.height(10.dp))
                // At most 25 characters wide, its lines balanced: "Clear your head." over "Ensydo keeps the list."
                val line = with(LocalDensity.current) { (TextSizes.textLg * 15.28f).toDp() }
                Txt(
                    stringResource(R.string.start_tagline),
                    HERO_LINE,
                    c.foreground,
                    Modifier.widthIn(max = line).testTag("start-tagline"),
                    maxLines = 3,
                    align = TextAlign.Center,
                )
            }
            // "device": the session kept here (a local profile's or an account's) or a new one
            // couldn't be read or written for now (the Keystore); Get started tries it again.
            val said = when {
                // Into a store that holds another's key: trying again never helps.
                keptMove?.bound == true -> if (accounts) R.string.start_move_bound else R.string.start_move_bound_only
                keptMove != null -> if (keptMove.broken) R.string.start_move_broken else R.string.start_move_locked
                else -> when (error) {
                    "local_keys" -> R.string.local_keys_missing
                    "device" -> R.string.start_kept_unreadable
                    // The profile didn't come back from its kept tasks (sync.start), for now.
                    "back" -> R.string.start_move_back
                    else -> null
                }
            }
            if (said != null) {
                Txt(
                    stringResource(said),
                    Type.xs,
                    c.destructive,
                    Modifier.fillMaxWidth().padding(bottom = 10.dp).announced().testTag("start-error"),
                    maxLines = 3,
                    align = TextAlign.Center,
                )
            } else if (left != null) {
                // @feature:account.logout @feature:account.delete
                Txt(
                    stringResource(if (left == LeftAccount.Deleted) R.string.delete_account_done else R.string.login_logged_out),
                    Type.xs,
                    c.mutedForeground,
                    Modifier.fillMaxWidth().padding(bottom = 10.dp).announced().testTag("start-left"),
                    maxLines = 3,
                    align = TextAlign.Center,
                )
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                val button = Modifier.fillMaxWidth()
                // @feature:onboarding.local-mode
                if (local) {
                    PrimaryButton(stringResource(if (kept) R.string.start_continue else R.string.start_get_started), "start-go", !busy, modifier = button, shape = BUTTON, style = BUTTON_TEXT, onClick = actions.onStart)
                    // What Get started gives, in one line with a shield: free, all features, private here.
                    Row(
                        Modifier.padding(top = 8.dp).testTag("start-fine"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Ico(LucidePaths.ShieldCheck, c.mutedForeground, size = 14.dp)
                        Txt(stringResource(R.string.start_caption), Type.xs, c.mutedForeground, maxLines = atLarge(4, 2))
                    }
                } else if (accounts) {
                    // Without Get started, the first way with an account is the one big button:
                    // Sync my devices where it's for sale, else Log in (or sign up). Not decided
                    // yet: its place kept, empty and untouchable.
                    when (ways) {
                        StartWays.SyncAndLogIn -> PrimaryButton(stringResource(R.string.start_sync_link), "start-create", !busy, modifier = button, shape = BUTTON, style = BUTTON_TEXT, onClick = actions.onSync)
                        StartWays.LogInOrSignUp -> PrimaryButton(stringResource(R.string.start_have_account), "start-login", !busy, modifier = button, shape = BUTTON, style = BUTTON_TEXT, onClick = actions.onLogin)
                        StartWays.LogIn -> PrimaryButton(stringResource(R.string.action_login), "start-login", !busy, modifier = button, shape = BUTTON, style = BUTTON_TEXT, onClick = actions.onLogin)
                        null -> Box(Modifier.alpha(0f).clearAndSetSemantics {}) {
                            PrimaryButton(stringResource(R.string.action_login), "start-pending", false, modifier = button, shape = BUTTON, style = BUTTON_TEXT, onClick = {})
                        }
                    }
                }
                // The ways with an account as one row of quiet links (the web's), always as tall
                // as one: what the server's answer puts in it moves nothing.
                if (accounts) Box(Modifier.padding(top = 26.dp).fillMaxWidth().heightIn(min = 44.dp).testTag("start-ways"), contentAlignment = Alignment.Center) {
                    FlowRow(
                        itemVerticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
                    ) {
                        when {
                            // The big button says it already.
                            !local && ways != StartWays.SyncAndLogIn -> Unit
                            ways == StartWays.SyncAndLogIn -> {
                                if (local) {
                                    QuietLink(stringResource(R.string.start_sync_link), "start-create", !busy, actions.onSync)
                                    Txt("·", Type.body, c.mutedForeground, Modifier.clearAndSetSemantics {})
                                }
                                QuietLink(stringResource(R.string.action_login), "start-login", !busy, actions.onLogin)
                            }
                            ways == StartWays.LogInOrSignUp -> QuietLink(stringResource(R.string.start_have_account), "start-login", !busy, actions.onLogin)
                            ways == StartWays.LogIn -> QuietLink(stringResource(R.string.action_login), "start-login", !busy, actions.onLogin)
                            else -> Unit
                        }
                    }
                }
                // @feature:sync.start
                // Delete only for kept tasks that will never come back here (they can't be read
                // any more, or the store is another's): not beside "try again in a moment".
                val deletes = keptMove != null && (keptMove.broken || keptMove.bound)
                if (keptMove != null && (keptMove.open || deletes)) FlowRow(
                    Modifier.padding(top = 18.dp),
                    itemVerticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
                ) {
                    if (keptMove.open) QuietLink(stringResource(R.string.start_open_as_is), "start-open-as-is", !busy, actions.onOpenAsItIs)
                    if (keptMove.open && deletes) Txt("·", Type.body, c.mutedForeground, Modifier.clearAndSetSemantics {})
                    if (deletes) QuietLink(stringResource(R.string.start_delete_kept), "start-delete-kept", !busy) { deleting = true }
                }
                // @feature:backup.restore
                if (local && !kept && accounts && restore && keptMove == null) Box(Modifier.padding(top = 8.dp)) {
                    FootLink(stringResource(R.string.backup_restore), "start-restore", !busy, actions.onRestore)
                }
                // @feature:app.lost-key
                if (lost) FootLink(stringResource(if (keptAside) R.string.lost_kept_title else R.string.lost_link), "start-lost", !busy, actions.onLost)
            }
        }
    }
}

/**
 * The ways with an account the start screen offers, the web's rule (StartScreen.svelte): new
 * accounts taken and sync for sale ([SyncAndLogIn]): Sync my devices, and Log in; new accounts
 * taken and nothing for sale ([LogInOrSignUp]): "Log in or sign up"; no new accounts (only with an
 * invitation, or none) or no answer ([LogIn]): Log in.
 */
enum class StartWays { SyncAndLogIn, LogInOrSignUp, LogIn }

/**
 * A way with an account, tapped on the start screen; [Join]: an invitation opened over a local
 * profile, its sign-up opened by the view model once the profile's tasks left (account.app-handoff).
 */
enum class StartWay { Sync, LogIn, Join }

/**
 * [StartWays] from the server's answers, the calls the web's start screen makes: `GET
 * /api/auth/methods` (`signup`: new accounts taken) and `GET /api/instance` (`billing`: sync is for
 * sale, the web's `syncOffered`, where there's a monthly price and a free trial; this app names no
 * price, as the web's Play build doesn't). Either unanswered (offline, an error): [StartWays.LogIn].
 */
internal fun startWays(methods: JSONObject?, instance: JSONObject?): StartWays {
    if (methods == null || instance == null) return StartWays.LogIn
    if (!methods.optBoolean("signup")) return StartWays.LogIn
    val billing = instance.optJSONObject("billing") ?: return StartWays.LogInOrSignUp
    val prices = billing.optJSONArray("prices")
    val month = prices != null && (0 until prices.length()).any { prices.optJSONObject(it)?.optString("id") == "month" }
    return if (month && billing.optInt("trialDays") > 0) StartWays.SyncAndLogIn else StartWays.LogInOrSignUp
}

/** Asks [server] for [startWays] (`ask`: method and path to its answer). Blocking: off the main thread. */
internal fun fetchStartWays(server: String, ask: (String) -> HttpResponse = { Http(server).send("GET", it, session = false) }): StartWays {
    fun json(path: String) = runCatching { ask(path).takeIf { it.status == 200 }?.let { JSONObject(it.text) } }.getOrNull()
    return startWays(json("/auth/methods"), json("/instance"))
}

/** The web's `text-3xl font-title title-xl` at `leading-[1.1]`. */
private val HERO_NAME = Type.title.copy(fontSize = TextSizes.text3xl, lineHeight = 33.sp)

/** The web's hero line: `text-lg leading-[1.45] font-[450] tracking-[-0.01em] text-balance`. */
private val HERO_LINE = Type.body.copy(
    fontSize = TextSizes.textLg,
    lineHeight = 26.1.sp,
    fontWeight = FontWeight(450),
    letterSpacing = (-0.01).em,
    lineBreak = LineBreak.Heading,
)

/** AuthButton: `rounded-md`, its words `text-base` (touch), semibold. */
private val BUTTON = RoundedCornerShape(Radii.radiusMd)
private val BUTTON_TEXT = Type.rowSemibold.copy(fontSize = TextSizes.textBase, lineHeight = 24.sp)

/** QuietLink in the foreground and medium: as tall as a control (44 dp), only as wide as its words. */
@Composable
private fun QuietLink(text: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    Box(Modifier.tap(enabled = enabled, onClick = onClick).heightIn(min = 44.dp).testTag(tag), contentAlignment = Alignment.Center) {
        Txt(text, Type.bodyMedium, c.foreground, maxLines = atLarge(), align = TextAlign.Center)
    }
}

/** The web's footer QuietLink: muted, as tall as a control. */
@Composable
private fun FootLink(text: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    Box(Modifier.tap(enabled = enabled, onClick = onClick).heightIn(min = 44.dp).testTag(tag), contentAlignment = Alignment.Center) {
        Txt(text, Type.body, c.mutedForeground, maxLines = atLarge(), align = TextAlign.Center)
    }
}

/**
 * The start screen's tick draws in once per start of the app, as the web's hero entrance plays
 * once per cold start (AuthFrame's `heroPlayed`): never again when the screen comes back (a log-out).
 */
internal object StartTick {
    private val played = AtomicBoolean(false)

    /** Whether this showing of the start screen draws the tick in: only the first of the process. */
    fun claim(): Boolean = !played.getAndSet(true)

    /** A new process, for tests. */
    @VisibleForTesting
    internal fun reset() = played.set(false)

    /** How much of the tick is drawn, 0 to 1, at the showing's start and on each frame it draws in (tests). */
    @VisibleForTesting
    @Volatile
    internal var drawn: ((Float) -> Unit)? = null
}

/** The web StartMark's draw-tick: 280 ms from 380 ms in, `--ease-out` (its own values, not tokens there either). */
private const val TICK_MS = 280
private const val TICK_DELAY_MS = 380

/** The launcher icon's parts: the cube without its tick, the tick, and the line a stroke follows to draw it. */
private class MarkParts(val cube: ImageVector, val tick: Path, val mid: Path) {
    val length = PathMeasure().apply { setPath(mid, false) }.length

    companion object {
        /** The favicon's units in the launcher icon's 108 (the tick's corners in both: 1.9582 ×, + (23.157, 15.325)). */
        private const val K = 1.9582f

        fun of(icon: ImageVector): MarkParts {
            val root = icon.root
            val paths = (0 until root.size).map { root[it] }.filterIsInstance<VectorPath>()
            val cube = ImageVector.Builder(
                defaultWidth = icon.defaultWidth,
                defaultHeight = icon.defaultHeight,
                viewportWidth = icon.viewportWidth,
                viewportHeight = icon.viewportHeight,
            ).apply {
                // The tick is the icon's last path (assets/build.ts writes it last, in white).
                for (p in paths.dropLast(1)) {
                    addPath(p.pathData, p.pathFillType, p.name, p.fill, p.fillAlpha, p.stroke, p.strokeAlpha, p.strokeLineWidth, p.strokeLineCap, p.strokeLineJoin, p.strokeLineMiter)
                }
            }.build()
            // The web's TICK_MID (lib/ensydo-tick.ts): M8.3,20.98 L15.75,27.09 L27.6,17.38.
            fun x(v: Float) = v * K + 23.157f
            fun y(v: Float) = v * K + 15.325f
            val mid = Path().apply {
                moveTo(x(8.3f), y(20.98f))
                lineTo(x(15.75f), y(27.09f))
                lineTo(x(27.6f), y(17.38f))
            }
            return MarkParts(cube, paths.last().pathData.toPath(), mid)
        }
    }
}

/**
 * The app's icon at [modifier]'s size (the web's StartMark, static/favicon.svg): the launcher's
 * foreground, drawn so its cube fills the box as the favicon's does.
 *
 * Motion contract (the web's StartMark, docs/motion.md): with [play], the icon is there from the
 * first frame, and only its white tick moves: it draws in along its middle line, from the short
 * arm's end to the long arm's, from 380 ms over 280 ms with `--ease-out` (a stroke along the line
 * masks it, as the web's mask does), then stays fully drawn. Nothing else moves and nothing
 * resizes. [play] is decided once per showing ([StartTick]: the first of the process, never with
 * reduced motion, as on the web); without it the tick is simply there. The fraction is read in
 * the draw phase only: no recomposition while it draws.
 */
@Composable
private fun StartMark(modifier: Modifier, play: Boolean) {
    val icon = ImageVector.vectorResource(R.drawable.ic_launcher_foreground_ensydo)
    val parts = remember(icon) { MarkParts.of(icon) }
    val cube = rememberVectorPainter(parts.cube)
    val drawn = remember { Animatable(if (play) 0f else 1f) }
    LaunchedEffect(Unit) {
        StartTick.drawn?.invoke(drawn.value)
        if (drawn.value < 1f) drawn.animateTo(1f, tween(TICK_MS, TICK_DELAY_MS, Ease.Out)) { StartTick.drawn?.invoke(value) }
    }
    Box(
        modifier.drawBehind {
            // The favicon's viewBox in the launcher icon's 108 units (assets/build.ts places the
            // cube at 1.96245 × + (23.09, 15.24)): from 26.05 on, 55.90 wide.
            val whole = size.width * (108f / 55.902f)
            val at = -whole * (26.05f / 108f)
            translate(at, at) {
                with(cube) { draw(Size(whole, whole)) }
                val k = whole / 108f
                val p = drawn.value
                scale(k, k, pivot = Offset.Zero) {
                    if (p >= 1f) {
                        drawPath(parts.tick, Color.White)
                    } else if (p > 0f) {
                        val canvas = drawContext.canvas
                        canvas.saveLayer(Rect(0f, 0f, 108f, 108f), Paint())
                        val len = parts.length
                        drawPath(
                            parts.mid,
                            Color.White,
                            style = Stroke(
                                width = 5.6f * 1.9582f,
                                join = StrokeJoin.Round,
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(len, len), phase = len * (1f - p)),
                            ),
                        )
                        drawPath(parts.tick, Color.White, blendMode = BlendMode.SrcIn)
                        canvas.restore()
                    }
                }
            }
        },
    )
}

/**
 * The web's Engraving: the mark (its one-colour icon, the tick cut out) blind-stamped into the
 * page, a shade into it, with a shadow on its top edge and a catch-light on its bottom edge.
 * Decoration only: no semantics, no touch.
 */
@Composable
private fun Engraving(modifier: Modifier) {
    val c = LocalColors.current
    val mono = painterResource(R.drawable.ic_launcher_monochrome_ensydo)
    val face = Ok.mix(Color.Black, c.background, if (c.dark) 0.10f else 0.04f)
    val lo = Color.Black.copy(alpha = if (c.dark) 0.35f else 0.11f)
    val hi = if (c.dark) Color.White.copy(alpha = 0.07f) else Color.White.copy(alpha = 0.9f)
    Box(
        modifier.drawBehind {
            // The engraving's viewBox (1.226, 5.226, 29.048 wide) in the icon's 108 units.
            val whole = size.width * (108f / 57.005f)
            val at = -whole * (25.5f / 108f)
            for ((dy, tint) in listOf(1.5.dp.toPx() to hi, -1.dp.toPx() to lo, 0f to face)) {
                translate(at, at + dy) { with(mono) { draw(Size(whole, whole), colorFilter = ColorFilter.tint(tint)) } }
            }
        },
    )
}

@Preview(widthDp = 412, heightDp = 915)
@Composable
private fun StartScreenPreview() {
    EnsydoTheme { StartScreen(busy = false, error = null, actions = StartActions({}, {}, {}), local = false) }
}
