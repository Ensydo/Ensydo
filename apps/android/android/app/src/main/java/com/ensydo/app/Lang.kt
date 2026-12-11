package com.ensydo.app

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/** Native text in the app's language (Settings → Language), not necessarily the phone's. */
object Lang {

    /** A context whose resources speak the language the web code put in the snapshot. */
    fun of(c: Context): Context {
        val tag = Store.snapshot(c).optString("locale", "")
        if (tag.isEmpty()) return c
        val conf = Configuration(c.resources.configuration)
        conf.setLocale(Locale.forLanguageTag(tag))
        return c.createConfigurationContext(conf)
    }
}
