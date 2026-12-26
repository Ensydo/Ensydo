package com.ensydo.app

/**
 * Shared or selected text as a quick-add card, the way the app's share target does it (share.ts,
 * sharedTask): the page's title (else the first line, else the site's name) links to the first
 * link, the rest is the description.
 */
data class SharedText(val title: String, val body: String, val link: String) {

    companion object {
        private val LINK = Regex("https?://\\S+")

        fun parse(subject: String, text: String): SharedText {
            val subject = subject.trim()
            val text = text.trim()
            val link = LINK.find(text)?.value ?: subject.takeIf { LINK.matches(it) }.orEmpty()
            var rest = (if (link.isEmpty()) text else text.replace(link, "")).trim()
            var name = subject
            if (name.isEmpty()) {
                val nl = rest.indexOf('\n')
                name = (if (nl < 0) rest else rest.substring(0, nl)).trim()
                rest = if (nl < 0) "" else rest.substring(nl + 1).trim()
            }
            if (LINK.matches(name)) {
                // Another link isn't a title: it stays in the description.
                if (name != link) rest = "$name\n\n$rest".trim()
                name = ""
            }
            if (name.isEmpty() && link.isNotEmpty()) name = host(link)
            return SharedText(name, rest, link)
        }

        /** The link without its scheme and "www.", as the card shows it. */
        fun shortLink(link: String): String = link.replaceFirst(Regex("^https?://(www\\.)?"), "")

        private val HOST = Regex("^https?://(?:[^@/?#]*@)?([^/?#:]+)")

        private fun host(link: String): String =
            HOST.find(link)?.groupValues?.get(1)?.replaceFirst(Regex("^www\\."), "") ?: link
    }
}
