package com.ensydo.app

import android.content.Context
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.os.LocaleList
import android.util.AttributeSet
import android.view.ViewStructure
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import androidx.annotation.RequiresApi
import com.getcapacitor.CapacitorWebView

/**
 * The app's WebView (res/layout/capacitor_bridge_layout_main.xml replaces Capacitor's): the page
 * runs at https://localhost, so autofill services were told the login form belongs to "localhost"
 * and offered nothing saved for app.ensydo.com on the web. This tells them the server's domain
 * instead ([AutofillDomain], set by the web code for the server it talks to). Password managers
 * believe a non-browser app's web domain only when the domain's /.well-known/assetlinks.json names
 * the app (`get_login_creds`, the server's routes/passkeys.rs), so a server that doesn't vouch for
 * this APK gets nothing from it.
 */
class EnsydoWebView(context: Context, attrs: AttributeSet?) : CapacitorWebView(context, attrs) {

    @RequiresApi(26)
    override fun onProvideAutofillVirtualStructure(structure: ViewStructure?, flags: Int) {
        val origin = AutofillDomain.get(context)
        super.onProvideAutofillVirtualStructure(
            if (structure == null || origin == null) structure else ServerDomainStructure(structure, origin),
            flags,
        )
    }
}

/** The origin autofill is told the app's pages belong to: the server's, https only. */
object AutofillDomain {
    private const val KEY = "autofillOrigin"

    @Volatile
    private var origin: String? = null

    @Volatile
    private var loaded = false

    fun get(c: Context): String? {
        if (!loaded) {
            origin = Store.prefs(c).getString(KEY, null)
            loaded = true
        }
        return origin
    }

    /** `url`: the server's (any path); null or not https: the app's own origin stays. */
    fun set(c: Context, url: String?) {
        val uri = url?.let(Uri::parse)
        val next = if (uri?.scheme == "https" && !uri.host.isNullOrEmpty()) "https://${uri.host}" else null
        origin = next
        loaded = true
        Store.prefs(c).edit().apply { if (next == null) remove(KEY) else putString(KEY, next) }.apply()
    }

    /** The web domain to report for one the WebView reports: its own origin becomes [origin]. */
    fun rewrite(domain: String?, origin: String): String? {
        if (domain == null) return null
        return if (Uri.parse(domain).host == APP_HOST) origin else domain
    }

    /** Capacitor's host for the bundled app (capacitor.config.json has no `server.hostname`). */
    const val APP_HOST = "localhost"
}

/**
 * Passes everything through to [inner] but the web domain, on every child too: Chromium sets it on
 * the form and on each field (FormData.fillViewStructure).
 */
@RequiresApi(26)
internal class ServerDomainStructure(private val inner: ViewStructure, private val origin: String) : ViewStructure() {
    override fun setWebDomain(domain: String?) = inner.setWebDomain(AutofillDomain.rewrite(domain, origin))
    override fun newChild(index: Int): ViewStructure = ServerDomainStructure(inner.newChild(index), origin)
    override fun asyncNewChild(index: Int): ViewStructure = ServerDomainStructure(inner.asyncNewChild(index), origin)

    override fun addChildCount(num: Int) = inner.addChildCount(num)
    override fun asyncCommit() = inner.asyncCommit()
    override fun getAutofillId(): AutofillId? = inner.autofillId
    override fun getChildCount() = inner.childCount
    override fun getExtras(): Bundle = inner.extras
    override fun getHint(): CharSequence? = inner.hint
    override fun getText(): CharSequence? = inner.text
    override fun getTextSelectionEnd() = inner.textSelectionEnd
    override fun getTextSelectionStart() = inner.textSelectionStart
    override fun hasExtras() = inner.hasExtras()
    override fun newHtmlInfoBuilder(tagName: String): HtmlInfo.Builder = inner.newHtmlInfoBuilder(tagName)
    override fun setAccessibilityFocused(state: Boolean) = inner.setAccessibilityFocused(state)
    override fun setActivated(state: Boolean) = inner.setActivated(state)
    override fun setAlpha(alpha: Float) = inner.setAlpha(alpha)
    override fun setAutofillHints(hint: Array<out String>?) = inner.setAutofillHints(hint)
    override fun setAutofillId(id: AutofillId) = inner.setAutofillId(id)
    override fun setAutofillId(parentId: AutofillId, virtualId: Int) = inner.setAutofillId(parentId, virtualId)
    override fun setAutofillOptions(options: Array<out CharSequence>?) = inner.setAutofillOptions(options)
    override fun setAutofillType(type: Int) = inner.setAutofillType(type)
    override fun setAutofillValue(value: AutofillValue?) = inner.setAutofillValue(value)
    override fun setCheckable(state: Boolean) = inner.setCheckable(state)
    override fun setChecked(state: Boolean) = inner.setChecked(state)
    override fun setChildCount(num: Int) = inner.setChildCount(num)
    override fun setClassName(className: String?) = inner.setClassName(className)
    override fun setClickable(state: Boolean) = inner.setClickable(state)
    override fun setContentDescription(contentDescription: CharSequence?) = inner.setContentDescription(contentDescription)
    override fun setContextClickable(state: Boolean) = inner.setContextClickable(state)
    override fun setDataIsSensitive(sensitive: Boolean) = inner.setDataIsSensitive(sensitive)
    override fun setDimens(left: Int, top: Int, scrollX: Int, scrollY: Int, width: Int, height: Int) =
        inner.setDimens(left, top, scrollX, scrollY, width, height)
    override fun setElevation(elevation: Float) = inner.setElevation(elevation)
    override fun setEnabled(state: Boolean) = inner.setEnabled(state)
    override fun setFocusable(state: Boolean) = inner.setFocusable(state)
    override fun setFocused(state: Boolean) = inner.setFocused(state)
    override fun setHint(hint: CharSequence?) = inner.setHint(hint)
    override fun setHtmlInfo(htmlInfo: HtmlInfo) = inner.setHtmlInfo(htmlInfo)
    override fun setId(id: Int, packageName: String?, typeName: String?, entryName: String?) =
        inner.setId(id, packageName, typeName, entryName)
    override fun setInputType(inputType: Int) = inner.setInputType(inputType)
    override fun setLocaleList(localeList: LocaleList?) = inner.setLocaleList(localeList)
    override fun setLongClickable(state: Boolean) = inner.setLongClickable(state)
    override fun setOpaque(opaque: Boolean) = inner.setOpaque(opaque)
    override fun setSelected(state: Boolean) = inner.setSelected(state)
    override fun setText(text: CharSequence?) = inner.setText(text)
    override fun setText(text: CharSequence?, selectionStart: Int, selectionEnd: Int) =
        inner.setText(text, selectionStart, selectionEnd)
    override fun setTextLines(charOffsets: IntArray?, baselines: IntArray?) = inner.setTextLines(charOffsets, baselines)
    override fun setTextStyle(size: Float, fgColor: Int, bgColor: Int, style: Int) =
        inner.setTextStyle(size, fgColor, bgColor, style)
    override fun setTransformation(matrix: Matrix?) = inner.setTransformation(matrix)
    override fun setVisibility(visibility: Int) = inner.setVisibility(visibility)

    // Not abstract (the base class drops them), so passed on too, on the Android versions that have them.
    @RequiresApi(28)
    override fun setImportantForAutofill(mode: Int) = inner.setImportantForAutofill(mode)
    @RequiresApi(28)
    override fun setMaxTextEms(maxEms: Int) = inner.setMaxTextEms(maxEms)
    @RequiresApi(28)
    override fun setMaxTextLength(maxLength: Int) = inner.setMaxTextLength(maxLength)
    @RequiresApi(28)
    override fun setMinTextEms(minEms: Int) = inner.setMinTextEms(minEms)
    @RequiresApi(30)
    override fun setTextIdEntry(entryName: String) = inner.setTextIdEntry(entryName)
    @RequiresApi(31)
    override fun setReceiveContentMimeTypes(mimeTypes: Array<out String>?) = inner.setReceiveContentMimeTypes(mimeTypes)
    @RequiresApi(34)
    override fun setHintIdEntry(entryName: String) = inner.setHintIdEntry(entryName)
    @RequiresApi(35)
    override fun setPendingCredentialRequest(
        request: android.credentials.GetCredentialRequest,
        callback: android.os.OutcomeReceiver<android.credentials.GetCredentialResponse, android.credentials.GetCredentialException>,
    ) = inner.setPendingCredentialRequest(request, callback)
    @RequiresApi(35)
    override fun getPendingCredentialRequest(): android.credentials.GetCredentialRequest? = inner.pendingCredentialRequest
    @RequiresApi(35)
    override fun getPendingCredentialCallback():
        android.os.OutcomeReceiver<android.credentials.GetCredentialResponse, android.credentials.GetCredentialException>? =
        inner.pendingCredentialCallback
    @RequiresApi(35)
    override fun clearCredentialManagerRequest() = inner.clearCredentialManagerRequest()
}
