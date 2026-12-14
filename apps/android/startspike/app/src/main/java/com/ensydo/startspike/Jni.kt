package com.ensydo.startspike

/**
 * The store read as one JNI call (jni/, MAUZHD3D): open, one storage request, close. Mode
 * `jni500` (Start.kt) compares it with UniFFI through JNA.
 */
object Jni {
    @JvmStatic external fun read(path: String, key: String, seed: ByteArray, json: String): String
}
