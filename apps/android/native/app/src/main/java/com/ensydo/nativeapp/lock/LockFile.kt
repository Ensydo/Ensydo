package com.ensydo.nativeapp.lock

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import org.json.JSONObject

/** How long after leaving the app the lock asks again. */
enum class LockAfter(val ms: Long) {
    AtOnce(0L),
    OneMinute(60_000L),
    FiveMinutes(5 * 60_000L),
    FifteenMinutes(15 * 60_000L),
    OneHour(60 * 60_000L),
}

/** The lock as it's set on this phone; [showsTasks]: notifications and the widget still show what the tasks are. */
data class LockSetting(val after: LockAfter = LockAfter.AtOnce, val showsTasks: Boolean = false) {
    companion object {
        /** What counts while the file can't be read: a broken file never opens the app or shows a title. */
        val Strictest = LockSetting()
    }
}

/**
 * The lock's setting on disk: the file is there while the lock is on, and gone while it's off, so
 * that one look at the folder says at the app's start whether to cover it. Not SharedPreferences:
 * a damaged one reads as empty, which would be "off". Not in a backup of the phone (noBackupFilesDir):
 * the lock is this phone's.
 */
class LockFile(private val file: File) {
    /** One look at the folder: the only part that may run on the main thread (at the start, before anything draws). */
    fun exists(): Boolean = file.exists()

    /** Off the main thread; null: off. */
    fun read(): LockSetting? {
        if (!file.exists()) return null
        return runCatching {
            val o = JSONObject(file.readText())
            LockSetting(LockAfter.valueOf(o.getString("after")), o.getBoolean("showsTasks"))
        }.getOrDefault(LockSetting.Strictest)
    }

    /** Off the main thread. Whole or not at all: written beside it and then put in its place. */
    @Throws(IOException::class)
    fun write(s: LockSetting) {
        val next = File(file.parentFile, "${file.name}.next")
        FileOutputStream(next).use {
            it.write(JSONObject().put("after", s.after.name).put("showsTasks", s.showsTasks).toString().toByteArray())
            it.fd.sync()
        }
        if (!next.renameTo(file)) throw IOException("the lock's setting couldn't be put in place")
    }

    /** Off the main thread. */
    @Throws(IOException::class)
    fun delete() {
        if (!file.delete() && file.exists()) throw IOException("the lock's setting couldn't be removed")
    }
}
