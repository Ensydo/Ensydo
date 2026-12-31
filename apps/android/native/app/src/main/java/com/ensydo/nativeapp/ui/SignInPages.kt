package com.ensydo.nativeapp.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ResetStep
import com.ensydo.nativeapp.UiState
import com.ensydo.nativeapp.core.ServerFound
import com.ensydo.nativeapp.screens.onboarding.Secret
import com.ensydo.nativeapp.ui.account.DeviceLinkActions
import com.ensydo.nativeapp.ui.account.DeviceLinkBody
import com.ensydo.nativeapp.ui.lucide.ChevronRight
import com.ensydo.nativeapp.ui.lucide.Fingerprint
import com.ensydo.nativeapp.ui.lucide.Globe
import com.ensydo.nativeapp.ui.lucide.Server
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The pages of signing in, from the first screen on; each is a whole screen that slides in over the one before. */
internal enum class SignInPage { Start, JoinExpired, LogIn, Server, Browser, TwoStep, BackupCode, Recover, DeviceLink, Forgot, ForgotSent, ResetCheck, ResetKey, StartOver, ResetPassword, SignUp, SignUpCode, SaveKey }

/**
 * Where signing in is: the first screen to the page shown. The steps come from the view model ([state]);
 * only what no server knows of is the screens' own: whether they are [open] past the first screen, the
 * page for another [server], and the one for a [backup] code.
 */
internal fun signInStack(state: UiState, open: Boolean, server: Boolean = false, backup: Boolean = false): List<SignInPage> = buildList {
    add(SignInPage.Start)
    val join = state.join
    val reset = state.reset
    when {
        // @feature:account.sign-up
        // (As deep as a sign-up gets, so it slides in after any of its steps.)
        state.recoveryKey != null -> addAll(listOf(SignInPage.LogIn, SignInPage.SignUp, SignInPage.SaveKey))
        !open -> {}
        // @feature:account.sign-up-invite-only
        join?.expired == true -> add(SignInPage.JoinExpired)
        // @feature:account.forgot-password
        reset != null -> {
            add(SignInPage.LogIn)
            when (reset.step) {
                ResetStep.Checking, ResetStep.CheckFailed -> add(SignInPage.ResetCheck)
                ResetStep.Key -> add(SignInPage.ResetKey)
                ResetStep.StartOver -> addAll(listOf(SignInPage.ResetKey, SignInPage.StartOver))
                ResetStep.Password -> {
                    if (reset.keyKept) add(SignInPage.ResetKey)
                    add(SignInPage.ResetPassword)
                }
            }
        }
        state.forgot != null -> addAll(listOf(SignInPage.LogIn, if (state.forgot.sentTo != null) SignInPage.ForgotSent else SignInPage.Forgot))
        state.twoStep -> {
            addAll(listOf(SignInPage.LogIn, SignInPage.TwoStep))
            if (backup) add(SignInPage.BackupCode)
        }
        // @feature:account.unlock-recovery-key
        state.recoverKey != null || state.linkShown != null -> {
            addAll(listOf(SignInPage.LogIn, SignInPage.Recover))
            // @feature:account.unlock-other-device
            if (state.linkShown != null) add(SignInPage.DeviceLink)
        }
        state.signingUp || state.signUpCodeTo != null -> {
            // An invitation signs up at once: there's no log-in before it.
            if (join == null) add(SignInPage.LogIn)
            add(SignInPage.SignUp)
            if (state.signUpCodeTo != null) add(SignInPage.SignUpCode) else if (server && join == null) add(SignInPage.Server)
        }
        else -> {
            add(SignInPage.LogIn)
            // @feature:account.app-handoff
            if (state.browserAsked) add(SignInPage.Browser) else if (server) add(SignInPage.Server)
        }
    }
}

/** Pages whose Back the view model refuses while it waits for an answer: Back does nothing then, rather than half of it. */
private val WAITS = setOf(
    SignInPage.Browser, SignInPage.SignUp, SignInPage.BackupCode, SignInPage.Recover, SignInPage.Forgot, SignInPage.ForgotSent,
    SignInPage.ResetCheck, SignInPage.ResetKey, SignInPage.StartOver, SignInPage.ResetPassword, SignInPage.SignUpCode,
)

/**
 * Whether Back does nothing on [page] just now: it waits ([busy]), or it shows the one copy of the recovery
 * key. ([free]: a sign-up from an invitation is only closed, and one that only asks the server gives that up.)
 */
internal fun signInHeld(page: SignInPage, busy: Boolean, free: Boolean = false): Boolean =
    page == SignInPage.SaveKey || (busy && page in WAITS && !(free && page == SignInPage.SignUp))

/**
 * Signing in, from the first screen ([start]) to the app: whole pages over everything, as long as nobody
 * is signed in ([visible]) or a new recovery key waits to be saved. [open]: past the first screen.
 */
@Composable
internal fun SignInPages(vm: AppViewModel, state: UiState, visible: Boolean, open: Boolean, onOpen: (Boolean) -> Unit, start: @Composable () -> Unit) {
    val shows = visible || state.recoveryKey != null
    val motion = LocalMotion.current
    AnimatedVisibility(shows, enter = EnterTransition.None, exit = if (motion.reduced) ExitTransition.None else fadeOut(tween(EnsydoTokens.duration.fade, easing = Ease.Out))) {
        val autofill = LocalAutofillManager.current
        var server by rememberSaveable { mutableStateOf(false) }
        var backup by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(state.twoStep) { if (!state.twoStep) backup = false }
        // (Held: while they fade the pages keep what they showed.)
        val now = rememberHeld(shows, state)
        val stack = rememberHeld(shows, signInStack(now, open, server, backup))
        val fields = rememberSignInFields(now)
        // The password goes with the log-in, once its page has slid away.
        LaunchedEffect(open) {
            if (open) return@LaunchedEffect
            delay(EnsydoTokens.duration.open + 100L)
            fields.password = ""
        }
        // Another page came in its place (a reset's link): the way back isn't to the server's.
        LaunchedEffect(stack) { if (SignInPage.Server !in stack) server = false }
        val close = {
            autofill?.cancel()
            onOpen(false)
        }
        // Once each time the log-in is opened, not again after a rotation or on the way back from a later page.
        var offered by rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(open) {
            if (open && !offered && now.fromBrowser == null && now.signInError == null && stack.last() == SignInPage.LogIn) vm.offerPasskey(fields.server)
            offered = open
        }
        // The last code's error is about that code: gone once the other kind is asked for.
        var switched by remember(state.signInError) { mutableStateOf(false) }
        // (Fading away already: nothing of it goes back.)
        val back: () -> Unit = {
            if (shows) when (stack.last()) {
                SignInPage.Start, SignInPage.SaveKey -> {}
                SignInPage.LogIn, SignInPage.JoinExpired -> {
                    vm.dropOffer()
                    // (Who can reset it was said for this once.)
                    vm.leaveForgot()
                    close()
                }
                SignInPage.Server -> server = false
                SignInPage.Browser -> vm.leaveBrowser()
                SignInPage.TwoStep -> vm.cancelTwoStep()
                SignInPage.BackupCode -> {
                    backup = false
                    switched = true
                }
                SignInPage.Recover -> vm.dropRecovery()
                SignInPage.DeviceLink -> vm.dropLink()
                SignInPage.StartOver -> vm.resetStep(ResetStep.Key)
                SignInPage.ResetPassword -> if (now.reset?.keyKept == true) vm.resetStep(ResetStep.Key) else vm.leaveForgot()
                SignInPage.Forgot, SignInPage.ForgotSent, SignInPage.ResetCheck, SignInPage.ResetKey -> vm.leaveForgot()
                SignInPage.SignUp -> if (now.join != null) close() else vm.toSignIn()
                SignInPage.SignUpCode -> vm.signUpBack()
            }
        }
        // A key in plain text is kept out of screenshots and the recents, until its page has slid away.
        val shown = now.showsSignInKey || now.recoveryKey != null
        var secret by remember { mutableStateOf(shown) }
        LaunchedEffect(shown) {
            if (!shown) delay(EnsydoTokens.duration.open + 100L)
            secret = shown
        }
        if (shown || secret) Secret("sign-in-key")
        Box(
            Modifier
                .fillMaxSize()
                // Nothing under them is tapped, nor reached with a keyboard once there's an app there.
                .pointerInput(Unit) {}
                .then(if (now.recoveryKey != null) Modifier.keyFocus() else Modifier),
        ) {
            SheetPages(stack, back, fill = LocalColors.current.greyPage.background, full = true, held = signInHeld(stack.last(), now.signingIn, free = now.join != null || now.askingSignUp)) { page ->
                // Each page keeps what it showed while another one is on top or it slides away.
                val top = page == stack.last()
                val s = rememberHeld(top, if (top) now else now.copy(signInError = null))
                // The arrow of a page that slides away does nothing more: a second tap isn't the next page's back.
                val leave = { if (page == stack.last()) back() }
                when (page) {
                    SignInPage.Start -> start()
                    // @feature:account.sign-up-invite-only
                    SignInPage.JoinExpired -> JoinExpiredBody(
                        onStart = {
                            vm.dropJoin(signIn = false)
                            close()
                        },
                        onLogin = { vm.dropJoin(signIn = true) },
                        onKeepThisDevice = if (s.localMoving) vm::keepThisDevice else null,
                        onBack = leave,
                    )
                    SignInPage.LogIn, SignInPage.SignUp -> SignInBody(
                        s,
                        up = page == SignInPage.SignUp,
                        fields = fields,
                        onSubmit = vm::signIn,
                        onSignUp = vm::signUp,
                        onMode = { signUp, at -> if (signUp) vm.startSignUp(at) else vm.toSignIn() },
                        onForgot = vm::forgot,
                        onPasskey = vm::signInWithPasskey,
                        onBrowser = vm::signInWithBrowser,
                        onKeepThisDevice = vm::keepThisDevice,
                        onServer = {
                            vm.dropOffer()
                            server = true
                        },
                        onTyping = vm::dropOffer,
                        onBack = leave,
                    )
                    SignInPage.Server -> ServerBody(
                        fields.server,
                        check = vm::findServer,
                        onUse = {
                            // (Back was quicker than the answer: that one isn't used.)
                            if (server) {
                                fields.server = it
                                server = false
                            }
                        },
                        onBack = leave,
                    )
                    // @feature:account.app-handoff
                    SignInPage.Browser -> BrowserBody(s, onAgain = { vm.signInWithBrowser(fields.server) }, onBack = leave)
                    SignInPage.TwoStep, SignInPage.BackupCode -> TwoStepBody(
                        if (switched) s.copy(signInError = null) else s,
                        onSubmit = vm::signInCode,
                        onBack = leave,
                        backup = page == SignInPage.BackupCode,
                        onBackup = {
                            backup = true
                            switched = true
                        },
                    )
                    // @feature:account.unlock-recovery-key
                    SignInPage.Recover -> s.recoverKey?.let { RecoveryUnlockBody(s, it, onUnlock = vm::unlockWithRecoveryKey, onBack = leave, onOtherDevice = vm::askLink) }
                    // @feature:account.unlock-other-device
                    SignInPage.DeviceLink -> s.linkShown?.let { DeviceLinkBody(it, DeviceLinkActions(onNew = vm::askLink, onBack = leave)) }
                    // @feature:account.forgot-password
                    SignInPage.Forgot -> ForgotBody(s, onSend = vm::sendForgot, onBack = leave)
                    SignInPage.ForgotSent -> ForgotSentBody(s, onAgain = vm::forgotAgain, onBack = leave)
                    SignInPage.ResetCheck, SignInPage.ResetKey, SignInPage.StartOver, SignInPage.ResetPassword -> ResetBody(
                        s,
                        remember(vm) { ResetActions(onKey = vm::resetWithKey, onSave = vm::resetSave, onStep = vm::resetStep, onRetry = vm::checkResetAgain, onPasskey = vm::resetWithPasskey) },
                        onBack = leave,
                        step = when (page) {
                            SignInPage.ResetKey -> ResetStep.Key
                            SignInPage.StartOver -> ResetStep.StartOver
                            SignInPage.ResetPassword -> ResetStep.Password
                            else -> s.reset?.step
                        },
                    )
                    // @feature:account.sign-up
                    SignInPage.SignUpCode -> SignUpCodeBody(s, onSubmit = vm::signUpWithCode, onResend = vm::resendSignUpCode, onBack = leave)
                    SignInPage.SaveKey -> s.recoveryKey?.let { RecoveryKeyBody(it, s.session?.email.orEmpty(), onDone = vm::recoveryKeyDone) }
                }
            }
        }
    }
}

/** The ways in besides a password, one to a card: a passkey, the browser this phone is logged in with, another server; and the privacy note. */
@Composable
internal fun MoreWaysSheet(
    visible: Boolean,
    enabled: Boolean,
    onDismiss: () -> Unit,
    onPasskey: (() -> Unit)?,
    onBrowser: (() -> Unit)?,
    onServer: () -> Unit,
    onPrivacy: () -> Unit,
) = EnsydoSheet(visible = visible, onDismiss = onDismiss) {
    MoreWays(enabled, onPasskey, onBrowser, onServer, onPrivacy)
}

@Composable
internal fun MoreWays(enabled: Boolean, onPasskey: (() -> Unit)?, onBrowser: (() -> Unit)?, onServer: () -> Unit, onPrivacy: () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).testTag("signin-ways")) {
        SheetHead(stringResource(R.string.signin_more), lines = 3)
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            // @feature:account.login-passkey
            // @feature:account.unlock-passkey
            if (onPasskey != null) WayCard(LucidePaths.Fingerprint, stringResource(R.string.passkeys_generic), stringResource(R.string.signin_passkey_desc), "signin-passkey", enabled, onPasskey)
            // @feature:account.app-handoff
            if (onBrowser != null) WayCard(LucidePaths.Globe, stringResource(R.string.signin_browser), stringResource(R.string.login_browser_hint), "signin-browser", enabled, onBrowser)
            WayCard(LucidePaths.Server, stringResource(R.string.signin_server), stringResource(R.string.signin_server_desc), "signin-server-open", true, onServer)
        }
        // @feature:account.privacy-note
        TextAction(stringResource(R.string.privacy), "login-privacy", Modifier.align(Alignment.CenterHorizontally).padding(top = 8.dp), onClick = onPrivacy)
        Spacer(Modifier.height(8.dp))
    }
}

/** One way in: its icon, its name, and in a line whom it's for. */
@Composable
private fun WayCard(icon: List<String>, title: String, desc: String, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val c = LocalColors.current
    PressBox(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp).testTag(tag),
        shape = joinedShape(0, 1),
        fill = c.item,
        contentAlignment = Alignment.CenterStart,
        enabled = enabled,
    ) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Ico(icon, c.foreground, 24.dp)
            Column(Modifier.weight(1f)) {
                Txt(title, Type.rowSemibold, c.foreground, maxLines = Int.MAX_VALUE)
                Txt(desc, Type.body, c.mutedForeground, maxLines = Int.MAX_VALUE)
            }
            Ico(LucidePaths.ChevronRight, c.mutedForeground, 16.dp)
        }
    }
}

/**
 * Another server: only for who runs their own. The address is asked first ([check]) and used ([onUse], as
 * its origin) once Ensydo answers there; [current] is the one used now.
 */
@Composable
internal fun ServerBody(current: String, check: suspend (String) -> ServerFound, onUse: (String) -> Unit, onBack: () -> Unit) {
    val another = current != DEFAULT_SERVER
    var typed by rememberSaveable { mutableStateOf(if (another) current.removePrefix("https://") else "") }
    var error by remember { mutableStateOf<ServerFound?>(null) }
    // (Leaving the page ends the asking with it.)
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf<Job?>(null) }
    val use = {
        error = null
        asking = scope.launch {
            val found = check(typed)
            asking = null
            if (found is ServerFound.Here) onUse(found.origin) else error = found
        }
    }
    val ready = asking == null && typed.isNotBlank()
    AuthPage(
        stringResource(R.string.signin_server),
        "server-page",
        onBack,
        sub = stringResource(R.string.signin_server_sub),
        foot = {
            PagePrimary(stringResource(R.string.signin_server_use), "signin-server-use", enabled = ready, onClick = use)
            if (another) PageSecondary(stringResource(R.string.signin_server_default), "signin-server-default") { onUse(DEFAULT_SERVER) }
        },
    ) {
        val wrong = when (error) {
            ServerFound.None -> stringResource(R.string.signin_server_none)
            ServerFound.Plain -> stringResource(R.string.signin_server_plain)
            ServerFound.Offline -> stringResource(R.string.login_unreachable)
            else -> null
        }
        SheetField(
            stringResource(R.string.signin_server_address),
            typed,
            {
                typed = it.trim()
                error = null
            },
            "signin-server",
            keyboard = KeyboardType.Uri,
            ime = ImeAction.Done,
            onDone = if (ready) use else null,
            inset = PAGE_INSET,
            autoCorrect = false,
            enabled = asking == null,
            error = wrong,
            outlined = true,
        )
        wrong?.let { FormError(it, "signin-server-error", PAGE_INSET) }
    }
}

/** The browser has the sign-in now: what to do there, and to open it again. */
// @feature:account.app-handoff
@Composable
internal fun BrowserBody(state: UiState, onAgain: () -> Unit, onBack: () -> Unit) = AuthPage(
    stringResource(R.string.signin_browser_title),
    "browser-page",
    onBack,
    backEnabled = !state.signingIn,
    sub = stringResource(R.string.signin_browser_sub),
    foot = { PagePrimary(stringResource(R.string.signin_browser_again), "signin-browser-again", enabled = !state.signingIn, onClick = onAgain) },
) {
    PagePicture(LucidePaths.Globe)
    SignInError(state.signInError, inset = PAGE_INSET)
}
