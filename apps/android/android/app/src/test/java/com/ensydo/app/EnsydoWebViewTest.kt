package com.ensydo.app

import android.graphics.Matrix
import android.os.Bundle
import android.os.LocaleList
import android.view.ViewStructure
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class EnsydoWebViewTest : AppTest() {

    @Test
    fun takesOnlyHttpsServers() {
        AutofillDomain.set(c, "https://app.ensydo.com/some/path")
        assertEquals("https://app.ensydo.com", AutofillDomain.get(c))
        AutofillDomain.set(c, "http://10.0.2.2:8860")
        assertNull(AutofillDomain.get(c))
        AutofillDomain.set(c, "ensydo.example")
        assertNull(AutofillDomain.get(c))
        AutofillDomain.set(c, "https://ensydo.example.org:8443")
        assertEquals("https://ensydo.example.org", AutofillDomain.get(c))
        AutofillDomain.set(c, null)
        assertNull(AutofillDomain.get(c))
    }

    @Test
    fun keptForTheNextStart() {
        AutofillDomain.set(c, "https://app.ensydo.com")
        assertEquals("https://app.ensydo.com", Store.prefs(c).getString("autofillOrigin", null))
    }

    @Test
    fun onlyTheAppsOwnOriginIsReplaced() {
        val origin = "https://app.ensydo.com"
        assertEquals(origin, AutofillDomain.rewrite("https://localhost", origin))
        assertEquals(origin, AutofillDomain.rewrite("https://localhost/", origin))
        assertEquals("https://accounts.example.com", AutofillDomain.rewrite("https://accounts.example.com", origin))
        assertNull(AutofillDomain.rewrite(null, origin))
    }

    /** What Chromium does with a login form (FormData.fillViewStructure): domain on the form and each field. */
    @Test
    fun theFormAndItsFieldsGetTheServersDomain() {
        val root = Recorder()
        val s = ServerDomainStructure(root, "https://app.ensydo.com")
        s.setWebDomain("https://localhost")
        s.addChildCount(2)
        val email = s.newChild(0)
        email.setWebDomain("https://localhost")
        email.setAutofillHints(arrayOf("username"))
        email.setAutofillValue(AutofillValue.forText("me@example.org"))
        val password = s.asyncNewChild(1)
        password.setWebDomain("https://localhost")
        password.setAutofillHints(arrayOf("current-password"))
        password.setDataIsSensitive(true)
        password.setMaxTextLength(64)

        assertEquals("https://app.ensydo.com", root.domain)
        assertEquals(2, root.childCount)
        assertEquals("https://app.ensydo.com", root.children[0].domain)
        assertArrayEquals(arrayOf("username"), root.children[0].gotHints)
        assertEquals("me@example.org", root.children[0].filled?.textValue.toString())
        assertEquals("https://app.ensydo.com", root.children[1].domain)
        assertArrayEquals(arrayOf("current-password"), root.children[1].gotHints)
        assertEquals(true, root.children[1].isSensitive)
        assertEquals(64, root.children[1].maxLen)
    }

    /** Remembers what the wrapper passes on. */
    private class Recorder : ViewStructure() {
        var domain: String? = null
        var gotHints: Array<out String>? = null
        var filled: AutofillValue? = null
        var isSensitive = false
        var maxLen = -1
        val children = mutableListOf<Recorder>()
        private var count = 0
        private val extras = Bundle()

        override fun setWebDomain(domain: String?) { this.domain = domain }
        override fun setAutofillHints(hint: Array<out String>?) { gotHints = hint }
        override fun setAutofillValue(value: AutofillValue?) { filled = value }
        override fun setDataIsSensitive(sensitive: Boolean) { isSensitive = sensitive }
        override fun setMaxTextLength(maxLength: Int) { maxLen = maxLength }
        override fun addChildCount(num: Int): Int { val at = count; count += num; return at }
        override fun setChildCount(num: Int) { count = num }
        override fun getChildCount() = count
        override fun newChild(index: Int): ViewStructure = Recorder().also { children.add(index, it) }
        override fun asyncNewChild(index: Int): ViewStructure = newChild(index)
        override fun getExtras() = extras
        override fun hasExtras() = !extras.isEmpty

        override fun asyncCommit() {}
        override fun getAutofillId(): AutofillId? = null
        override fun getHint(): CharSequence? = null
        override fun getText(): CharSequence? = null
        override fun getTextSelectionEnd() = -1
        override fun getTextSelectionStart() = -1
        override fun newHtmlInfoBuilder(tagName: String): HtmlInfo.Builder = throw UnsupportedOperationException()
        override fun setAccessibilityFocused(state: Boolean) {}
        override fun setActivated(state: Boolean) {}
        override fun setAlpha(alpha: Float) {}
        override fun setAutofillId(id: AutofillId) {}
        override fun setAutofillId(parentId: AutofillId, virtualId: Int) {}
        override fun setAutofillOptions(options: Array<out CharSequence>?) {}
        override fun setAutofillType(type: Int) {}
        override fun setCheckable(state: Boolean) {}
        override fun setChecked(state: Boolean) {}
        override fun setClassName(className: String?) {}
        override fun setClickable(state: Boolean) {}
        override fun setContentDescription(contentDescription: CharSequence?) {}
        override fun setContextClickable(state: Boolean) {}
        override fun setDimens(left: Int, top: Int, scrollX: Int, scrollY: Int, width: Int, height: Int) {}
        override fun setElevation(elevation: Float) {}
        override fun setEnabled(state: Boolean) {}
        override fun setFocusable(state: Boolean) {}
        override fun setFocused(state: Boolean) {}
        override fun setHint(hint: CharSequence?) {}
        override fun setHtmlInfo(htmlInfo: HtmlInfo) {}
        override fun setId(id: Int, packageName: String?, typeName: String?, entryName: String?) {}
        override fun setInputType(inputType: Int) {}
        override fun setLocaleList(localeList: LocaleList?) {}
        override fun setLongClickable(state: Boolean) {}
        override fun setOpaque(opaque: Boolean) {}
        override fun setSelected(state: Boolean) {}
        override fun setText(text: CharSequence?) {}
        override fun setText(text: CharSequence?, selectionStart: Int, selectionEnd: Int) {}
        override fun setTextLines(charOffsets: IntArray?, baselines: IntArray?) {}
        override fun setTextStyle(size: Float, fgColor: Int, bgColor: Int, style: Int) {}
        override fun setTransformation(matrix: Matrix?) {}
        override fun setVisibility(visibility: Int) {}
    }
}
