package com.ensydo.app

import android.Manifest
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.service.quicksettings.TileService
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.text.InputType
import android.transition.AutoTransition
import android.transition.TransitionManager
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.widget.doAfterTextChanged
import com.ensydo.nativeapp.MainActivity
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.capture.OldIntents
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.lock.AppLock
import com.ensydo.nativeapp.ui.LegacyLanguage
import com.ensydo.nativeapp.widget.GlancePlace
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.sin

/**
 * Quick add over whatever is on screen: a card at the bottom with the keyboard
 * up, the app doesn't open. A title, for the Inbox (from a list widget's + for its place): dates, "~list", #tags and !priorities are
 * typed (the core reads them as it saves it, [QuickAdds]), everything else is "Open in app".
 * Shared or selected text also shows its link and description.
 *
 * Opened by the launcher shortcuts, the Quick Settings tile (also on the lock screen: it can only
 * add, it shows nothing), the widget's +, the quick-add notification, the share sheet ("Quick
 * add to Ensydo") and the text selection menu ("Add to Ensydo"). The mic speaks the title (Android's speech
 * recognizer, on the phone where it can); "Speak a task" and a long press on the tile start with it.
 * The notification's "Speak" is hands-free: what's said is saved once you stop talking.
 *
 * The Capacitor app's activity, look and name (pinned shortcuts open it by that): the update in
 * place finds it where it was.
 */
// @feature:capture.quick-add-over-apps @feature:capture.launcher-shortcuts
class QuickAddActivity : Activity() {

    private lateinit var title: EditText
    /** The mic; while listening a red pill: stop square, "Listening" (or "Let go to stop"), level bars. */
    private lateinit var voice: ViewGroup
    private lateinit var mic: ImageView
    private lateinit var stopIcon: View
    private lateinit var voiceLabel: TextView
    private lateinit var bars: ViewGroup
    private var pulse: ObjectAnimator? = null
    private lateinit var save: ImageButton

    private lateinit var body: EditText
    private lateinit var linkRow: View
    /** A shared link, or "": the title links to it (`[title](link)`, made by the app). */
    private var link = ""

    private var recognizer: SpeechRecognizer? = null
    private var listening = false
    /** The on-device recognizer lacks the language: the phone's usual one instead. */
    private var onDeviceFailed = false
    /** The finger is on the mic since it started listening. */
    private var pressed = false
    /** Held past HOLD_MS: letting go stops. A shorter tap leaves it listening until the pill is tapped. */
    private var holdMode = false
    /** A tap on the pill while listening stops it when the finger lifts. */
    private var stopOnUp = false
    /** Something was heard since the mic was turned on (else "Didn't catch that"). */
    private var heardAny = false
    /** Pauses in a row with nothing said: after MAX_SILENCES a tapped mic turns itself off. */
    private var silences = 0
    private var speechIntent: Intent? = null
    private val holdCheck = Runnable {
        if (pressed && listening) {
            holdMode = true
            updateMic()
        }
    }
    /** Saves on the first thing heard (the notification's "Speak"); touching the card turns it off. */
    private var handsFree = false
    /** The title before listening: what's said goes after it. */
    private var before = ""

    /** On its way to the disk: a second tap doesn't add it again. */
    private var saving = false
    /** The task's id: the card's from its start, so one saved again after a rotation is the same task. */
    private lateinit var id: String
    /** The id of the kept task the card was opened with ([EXTRA_OFFERED]), and whether it's in the fields. */
    private var offered: String? = null
    private var filled = true
    /** Opened on the lock screen: the only time it may show over it. */
    private var overLock = false
    /** The phone unlocked: with the card up, it isn't resumed for that. */
    private val unlocked = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = underLock()
    }

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(LegacyLanguage.wrap(newBase))
    }

    @Suppress("DEPRECATION")
    private fun showOverLock() {
        val flag = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
        when {
            Build.VERSION.SDK_INT >= 27 -> setShowWhenLocked(overLock)
            overLock -> window.addFlags(flag)
            else -> window.clearFlags(flag)
        }
    }

    private val imm get() = getSystemService(InputMethodManager::class.java)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        // Over the lock screen only when it was opened there (the tile, the notification); "Open in
        // app" asks to unlock first. The manifest's showWhenLocked lets the system start it there;
        // a card opened on an unlocked phone, and shared or selected text, goes under the lock.
        overLock = state?.getBoolean(OVER_LOCK)
            ?: (getSystemService(KeyguardManager::class.java).isKeyguardLocked && !carriesText(intent))
        showOverLock()
        // EXPORTED: SystemUI sends the message, an app of its own to Android; no other app may send it.
        ContextCompat.registerReceiver(this, unlocked, IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_EXPORTED)
        // Asked with a text typed earlier: only by the open app (any app can start this activity), and asked again later.
        if (shutFor(intent.getStringExtra(EXTRA_OFFERED))) return
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val speak = state == null && speakAtStart(intent)
        // Only from the app's own notification: any app can start this activity.
        handsFree = speak && intent.getBooleanExtra(EXTRA_HANDS_FREE, false) &&
            componentName.className == HANDS_FREE
        window.setSoftInputMode(
            (if (speak) WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN else WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE) or
                @Suppress("DEPRECATION") WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        )
        setContentView(R.layout.quick_add)

        val root = findViewById<View>(R.id.qa_root)
        val card = findViewById<View>(R.id.qa_card)
        root.setOnClickListener { close() }
        card.setOnClickListener {}
        // Edge to edge: the card sits on the keyboard, or on the navigation bar.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.navigationBars())
            v.setPadding(0, 0, 0, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        title = findViewById(R.id.qa_title)
        body = findViewById(R.id.qa_body)
        linkRow = findViewById(R.id.qa_link_row)
        voice = findViewById(R.id.qa_voice)
        mic = findViewById(R.id.qa_mic)
        stopIcon = findViewById(R.id.qa_stop)
        voiceLabel = findViewById(R.id.qa_voice_label)
        bars = findViewById(R.id.qa_bars)
        save = findViewById(R.id.qa_save)
        val expand = findViewById<ImageButton>(R.id.qa_expand)

        title.hint = getString(R.string.new_task_hint)
        body.hint = getString(R.string.description)
        val removeLink = findViewById<ImageButton>(R.id.qa_link_remove)
        removeLink.contentDescription = getString(R.string.remove_link)
        removeLink.setOnClickListener {
            link = ""
            linkRow.visibility = View.GONE
        }
        // Several lines as it grows, but Enter saves.
        title.setRawInputType(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT)
        title.imeOptions = EditorInfo.IME_ACTION_DONE
        title.setOnEditorActionListener { _, id, ev ->
            val enter = ev != null && ev.keyCode == KeyEvent.KEYCODE_ENTER && ev.action == KeyEvent.ACTION_DOWN
            if (id == EditorInfo.IME_ACTION_DONE || enter) {
                save()
                true
            } else {
                false
            }
        }
        title.doAfterTextChanged { updateSave() }
        // Typing while listening: the typed text wins.
        title.setOnClickListener {
            handsFree = false
            stopListening()
            imm.showSoftInput(title, InputMethodManager.SHOW_IMPLICIT)
        }

        save.setOnClickListener { save() }
        save.contentDescription = getString(R.string.add)
        expand.contentDescription = getString(R.string.open_in_app)
        expand.setOnClickListener { openInApp() }
        voice.setOnTouchListener(::onVoiceTouch)
        // TalkBack and keyboards click instead of touching: tap to start, tap to stop.
        voice.setOnClickListener {
            handsFree = false
            if (listening) stopListening() else listen()
        }
        voice.visibility = if (voiceAvailable()) View.VISIBLE else View.GONE
        updateMic()

        // Made anew (a rotation): what was shared is in the fields already, its link may have been removed.
        offered = intent.getStringExtra(EXTRA_OFFERED)
        id = offered ?: state?.getString(ID) ?: UUID.randomUUID().toString()
        // It would hand over its text and leave none here, before the app has it.
        if (offered != null) expand.visibility = View.GONE
        filled = offered == null || state?.getBoolean(FILLED) == true
        if (!filled) takeOffered(offered!!) else if (state == null) takeShared(intent) else shown(state.getString(LINK).orEmpty())
        // Back is a no to it; a tap beside the card, or leaving the app, isn't.
        if (offered != null && Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::refuse)
        enable()
        title.requestFocus()
        if (speak) listen()
        else title.postDelayed({ imm.showSoftInput(title, InputMethodManager.SHOW_IMPLICIT) }, 50)
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putBoolean(OVER_LOCK, overLock)
        out.putString(LINK, link)
        out.putBoolean(FILLED, filled)
        out.putString(ID, id)
    }

    // @feature:settings.app-lock
    /** The app's lock is closed: the text of [offered] doesn't show, and the card goes. Adding a new task needs no unlocking. */
    private fun shutFor(offered: String?): Boolean {
        if (offered == null || !AppLock.of(this).shut()) return false
        QuickAdds.notNow(offered)
        finish()
        return true
    }

    override fun onStart() {
        super.onStart()
        shutFor(offered)
    }

    override fun onResume() {
        super.onResume()
        if (!getSystemService(KeyguardManager::class.java).isKeyguardLocked) underLock()
    }

    /** Unlocked with the card up: it, and what's typed, goes under the next lock. */
    private fun underLock() {
        if (!overLock) return
        overLock = false
        showOverLock()
    }

    override fun onStop() {
        super.onStop()
        // Not onPause: the microphone permission dialog pauses the card too.
        stopListening()
    }

    override fun onDestroy() {
        unregisterReceiver(unlocked)
        destroyRecognizer()
        super.onDestroy()
    }

    override fun finish() {
        super.finish()
        if (Build.VERSION.SDK_INT >= 34) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, R.anim.qa_out)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, R.anim.qa_out)
        }
    }

    @Deprecated("Android 13 and later ask the callback of onCreate")
    override fun onBackPressed() = refuse()

    /** Back: one that was [offered] isn't wanted. (Not before it was seen, nor while it's being added.) */
    private fun refuse() {
        if (offered != null && filled && !saving) QuickAdds.drop(this, id)
        finish()
    }

    /** A tap beside the card is easily a slip: one that was [offered] is asked about again at the app's next start. */
    private fun close() {
        if (offered != null) QuickAdds.notNow(id)
        finish()
    }

    /** What was [offered] isn't in the fields yet: nothing typed meanwhile would be lost under it. */
    private fun enable() {
        for (v in listOf(title, body, voice)) v.isEnabled = filled
        updateSave()
    }

    private fun text(): String = title.text.toString().trim()

    private fun updateSave() {
        val ok = text().isNotEmpty() && !saving && filled
        save.isEnabled = ok
        save.alpha = if (ok) 1f else 0.4f
    }

    private fun save() {
        val t = text()
        if (t.isEmpty() || saving || !filled) return
        stopListening()
        saving = true
        updateSave()
        val place = GlancePlace.of(intent.getStringExtra(OldIntents.PLACE))
        QuickAdds.save(this, t, body.text.toString().trim(), link, id, place?.list.orEmpty(), place?.start().orEmpty()) { kept -> runOnUiThread { saved(kept) } }
    }

    /** Kept on the phone: the card goes. Not kept: it says so and stays, with what was typed. */
    private fun saved(kept: QuickAdds.Kept) {
        saving = false
        val said = when (kept) {
            QuickAdds.Kept.Kept -> R.string.added
            QuickAdds.Kept.Later -> R.string.quick_add_later
            QuickAdds.Kept.Moving -> R.string.quick_add_moving
            QuickAdds.Kept.SignedOut -> R.string.open_to_log_in
            QuickAdds.Kept.Failed -> R.string.quick_add_failed
        }
        // (Its application's context: the card may be gone by now.)
        val long = kept == QuickAdds.Kept.Moving || kept == QuickAdds.Kept.Later
        Toast.makeText(applicationContext, getString(said), if (long) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()
        if (kept == QuickAdds.Kept.Kept || kept == QuickAdds.Kept.Later) finish() else updateSave()
    }

    private fun openInApp() {
        // On its way to the disk already: not handed over as well.
        if (saving) return
        stopListening()
        val i = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val more = body.text.toString().trim()
        // (While the app is locked a title too: a share is kept at once, a draft would wait for the unlocking in memory alone.)
        if (link.isNotEmpty() || more.isNotEmpty() || AppLock.of(this).shut() && text().isNotBlank()) {
            // The app's own share: the task is made with its link and description and opened.
            i.setAction(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, text())
                .putExtra(Intent.EXTRA_TEXT, "$link\n\n$more".trim())
        } else {
            i.putExtra(OldIntents.DRAFT, title.text.toString()).putExtra(OldIntents.PLACE, intent.getStringExtra(OldIntents.PLACE))
        }
        val km = getSystemService(KeyguardManager::class.java)
        if (km != null && km.isKeyguardLocked) {
            km.requestDismissKeyguard(
                this,
                object : KeyguardManager.KeyguardDismissCallback() {
                    override fun onDismissSucceeded() {
                        startActivity(i)
                        finish()
                    }
                }
            )
            return
        }
        startActivity(i)
        // The app has it now.
        finish()
    }

    // Shared and selected text

    /** The share sheet's "Quick add" and the selection menu's "Add to Ensydo": the card filled in (SharedText). */
    private fun takeShared(i: Intent) {
        val (subject, shared) = when (i.action) {
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty() to i.getCharSequenceExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_PROCESS_TEXT -> "" to i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)
            else -> return
        }
        val text = shared?.toString().orEmpty()
        if (subject.isBlank() && text.isBlank()) return
        val s = SharedText.parse(subject, text)
        title.setText(s.title)
        title.setSelection(title.length())
        body.setText(s.body)
        shown(s.link)
    }

    /** One typed while the old app's data moved that nothing says whose it is: is it theirs? ([QuickAdds.offer]) */
    private fun takeOffered(id: String) {
        QuickAdds.offered(this, id) { event ->
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (event == null) return@runOnUiThread finish()
                filled = true
                title.setText(event.optString("title"))
                title.setSelection(title.length())
                body.setText(event.optString("body"))
                shown(event.optString("link"))
                enable()
                title.requestFocus()
                imm.showSoftInput(title, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    /** The card of a share or selected text: with a description, and the [shared] link if there's one. */
    private fun shown(shared: String) {
        if (!carriesText(intent)) return
        link = shared
        body.visibility = View.VISIBLE
        if (link.isNotEmpty()) {
            findViewById<TextView>(R.id.qa_link).text = SharedText.shortLink(link)
            linkRow.visibility = View.VISIBLE
        }
    }

    // Voice

    private fun voiceAvailable(): Boolean =
        SpeechRecognizer.isRecognitionAvailable(this) ||
            (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this))

    private fun listen() {
        if (!voiceAvailable()) {
            Toast.makeText(this, getString(R.string.voice_unavailable), Toast.LENGTH_SHORT).show()
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_MIC)
            return
        }
        destroyRecognizer()
        val onDevice = Build.VERSION.SDK_INT >= 31 && !onDeviceFailed && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        recognizer = (if (onDevice) SpeechRecognizer.createOnDeviceSpeechRecognizer(this) else SpeechRecognizer.createSpeechRecognizer(this))
            .apply { setRecognitionListener(Listener(onDevice)) }
        speechIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language())
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
        heardAny = false
        silences = 0
        setListening(true)
        // The keyboard stays as it is: closing it for the mic made the card jump down.
        // Started by voice (the tile), it was never open.
        startRecognizer()
    }

    /** Listens (again): after a pause the recognizer ends, and goes on while the mic is still on. */
    private fun startRecognizer() {
        before = text()
        recognizer?.startListening(speechIntent)
    }

    /** Down starts listening; letting go stops it after a hold, a tap on the red pill stops it. */
    @SuppressLint("ClickableViewAccessibility")
    private fun onVoiceTouch(v: View, e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                v.isPressed = true
                handsFree = false
                if (listening) {
                    stopOnUp = true
                    return true
                }
                pressed = true
                holdMode = false
                listen()
                v.postDelayed(holdCheck, HOLD_MS)
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                v.isPressed = false
                v.removeCallbacks(holdCheck)
                val stop = stopOnUp || holdMode
                pressed = false
                stopOnUp = false
                holdMode = false
                if (stop) stopListening() else updateMic()
            }
        }
        return true
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        if (code != REQUEST_MIC) return
        if (results.isNotEmpty() && results[0] == PackageManager.PERMISSION_GRANTED) listen()
        else Toast.makeText(this, getString(R.string.voice_denied), Toast.LENGTH_SHORT).show()
    }

    /** The app's language (Settings → Language) with the phone's region when they match: "de-AT". */
    private fun language(): String {
        val app = resources.configuration.locales[0]
        val phone = Locale.getDefault()
        if (app.country.isEmpty() && app.language == phone.language) return phone.toLanguageTag()
        return app.toLanguageTag()
    }

    private fun stopListening() {
        if (!listening) return
        recognizer?.stopListening()
        setListening(false)
    }

    private fun destroyRecognizer() {
        recognizer?.destroy()
        recognizer = null
    }

    private fun setListening(on: Boolean) {
        listening = on
        updateMic()
    }

    private fun updateMic() {
        TransitionManager.beginDelayedTransition(voice.parent as ViewGroup, AutoTransition().setDuration(160))
        val shown = if (listening) View.VISIBLE else View.GONE
        stopIcon.visibility = shown
        voiceLabel.visibility = shown
        bars.visibility = shown
        mic.visibility = if (listening) View.GONE else View.VISIBLE
        save.visibility = if (listening) View.GONE else View.VISIBLE
        voiceLabel.text = getString(if (holdMode) R.string.let_go else R.string.listening_now)
        voice.contentDescription = getString(if (listening) R.string.stop_listening else R.string.speak)
        if (listening) {
            if (pulse == null) {
                val bg = getDrawable(R.drawable.qa_voice_on)!!.mutate() as GradientDrawable
                voice.background = bg
                // A slow blink between two reds: it's on.
                pulse = ObjectAnimator.ofArgb(bg, "color", getColor(R.color.qa_recording), getColor(R.color.qa_recording_dim)).apply {
                    duration = 600
                    repeatMode = ValueAnimator.REVERSE
                    repeatCount = ValueAnimator.INFINITE
                    start()
                }
            }
        } else {
            pulse?.cancel()
            pulse = null
            voice.setBackgroundResource(R.drawable.qa_mic_bg)
            level(0f)
        }
    }

    /** The bars follow the voice: 0 quiet, 1 loud; each a little different, like the mockup. */
    private fun level(level: Float) {
        val t = System.currentTimeMillis() / 90
        for (i in 0 until bars.childCount) {
            val shape = 0.4f + 0.6f * abs(sin(i * 1.3 + t * 0.6)).toFloat()
            bars.getChildAt(i).scaleY = 0.2f + 0.8f * level * shape
        }
    }

    /** What was said so far after what was there before. */
    private fun heard(results: Bundle) {
        var s = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
        if (s.isNullOrEmpty()) return
        heardAny = true
        silences = 0
        // The recognizer doesn't capitalise; a title starts with a capital as when typed.
        if (before.isEmpty()) s = s.substring(0, 1).uppercase(Locale.getDefault()) + s.substring(1)
        title.setText(if (before.isEmpty()) s else "$before $s")
        title.setSelection(title.length())
    }

    private inner class Listener(private val onDevice: Boolean) : RecognitionListener {

        override fun onReadyForSpeech(params: Bundle?) {}

        override fun onBeginningOfSpeech() {}

        override fun onRmsChanged(rms: Float) {
            // About -2 dB in silence to 10 when speaking.
            if (listening) level(((rms + 2f) / 12f).coerceIn(0f, 1f))
        }

        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {}

        override fun onError(error: Int) {
            if (onDevice && (error == ERROR_LANGUAGE_NOT_SUPPORTED || error == ERROR_LANGUAGE_UNAVAILABLE)) {
                onDeviceFailed = true
                listen()
                return
            }
            val silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
            // Hands-free: a pause after something was heard ends it.
            if (handsFree && silence && text().isNotEmpty()) return save()
            // A pause doesn't end it: letting go or the pill does (a tapped mic gives up after a while).
            if (listening && silence && ((pressed && holdMode) || ++silences < MAX_SILENCES)) {
                startRecognizer()
                return
            }
            val wasListening = listening
            setListening(false)
            destroyRecognizer()
            if (!wasListening || (silence && heardAny)) return
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                Toast.makeText(this@QuickAddActivity, getString(R.string.voice_denied), Toast.LENGTH_SHORT).show()
            } else if (error != SpeechRecognizer.ERROR_CLIENT) {
                Toast.makeText(this@QuickAddActivity, getString(R.string.voice_failed), Toast.LENGTH_SHORT).show()
            }
        }

        override fun onResults(results: Bundle) {
            heard(results)
            if (handsFree && text().isNotEmpty()) return save()
            // Still on (the pill wasn't tapped, the finger is still down): go on after the pause.
            if (listening) {
                startRecognizer()
                return
            }
            destroyRecognizer()
        }

        override fun onPartialResults(partial: Bundle) {
            if (listening) heard(partial)
        }

        override fun onEvent(type: Int, params: Bundle?) {}
    }

    companion object {
        /** Start listening at once ("Speak a task", a long press on the tile). */
        const val ACTION_SPEAK = "com.ensydo.app.SPEAK"
        /** With ACTION_SPEAK: save once the speaking stops, no tap needed. Only through HANDS_FREE. */
        const val EXTRA_HANDS_FREE = "com.ensydo.app.HANDS_FREE"
        /** The activity-alias for hands-free, which other apps can't start (not exported). */
        const val HANDS_FREE = "com.ensydo.app.QuickAddHandsFree"

        private const val REQUEST_MIC = 1
        private const val OVER_LOCK = "overLock"
        private const val LINK = "link"
        private const val FILLED = "filled"
        private const val ID = "id"
        /** The id of a kept task to ask about, never its text ([QuickAdds.offer]). Another app can't know one. */
        private const val EXTRA_OFFERED = "com.ensydo.app.OFFERED"

        /** The card filled in with the kept task [id], over the app. */
        fun offer(c: Context, id: String): Intent =
            Intent(c, QuickAddActivity::class.java).putExtra(EXTRA_OFFERED, id).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)

        private const val HOLD_MS = 350L
        private const val MAX_SILENCES = 3
        /** SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED and ERROR_LANGUAGE_UNAVAILABLE (API 31). */
        private const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
        private const val ERROR_LANGUAGE_UNAVAILABLE = 13

        /** Text of another app's (shared, selected), or a kept task's. */
        private fun carriesText(i: Intent): Boolean = i.action == Intent.ACTION_SEND || i.action == Intent.ACTION_PROCESS_TEXT || i.hasExtra(EXTRA_OFFERED)

        private fun speakAtStart(i: Intent): Boolean =
            i.action == ACTION_SPEAK || i.action == TileService.ACTION_QS_TILE_PREFERENCES
    }
}
