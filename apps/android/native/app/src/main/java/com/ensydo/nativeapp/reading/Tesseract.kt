package com.ensydo.nativeapp.reading

import android.content.res.AssetManager
import android.graphics.Bitmap
import com.sun.jna.Callback
import com.sun.jna.Memory
import com.sun.jna.Native
import com.sun.jna.NativeLibrary
import com.sun.jna.Pointer
import java.io.IOException

/**
 * Tesseract (docs/decisions/native-app-reads-pictures-with-tesseract.md), English and German with
 * the word data the web ships: nothing leaves the phone and nothing is downloaded. Runs in
 * [ReaderService]'s process only, which has no files: the word data goes from the app's assets into
 * its memory, which its Java wrapper can't do, so its C interface is called.
 */
internal class Tesseract private constructor(private val lib: NativeLibrary, private val api: Pointer) {
    /** The words in [picture] (ARGB_8888), which it recycles. */
    fun words(picture: Bitmap): String {
        val row = picture.rowBytes
        Memory(row.toLong() * picture.height).use { pixels ->
            picture.copyPixelsToBuffer(pixels.getByteBuffer(0, pixels.size()))
            // Takes its own copy.
            call("TessBaseAPISetImage", api, pixels, picture.width, picture.height, BYTES, row)
        }
        picture.recycle()
        val text = lib.getFunction("TessBaseAPIGetUTF8Text").invokePointer(arrayOf(api)) ?: return ""
        return text.getString(0, "UTF-8").also {
            call("TessDeleteText", text)
            call("TessBaseAPIClear", api)
        }
    }

    private fun call(name: String, vararg args: Any?) = lib.getFunction(name).invokeVoid(args)

    /** Tesseract's `FileReader`: fills [into], a `std::vector<char>`, with the word data called [name]; 0 when there's none. */
    fun interface WordData : Callback {
        fun invoke(name: Pointer, into: Pointer): Byte
    }

    companion object {
        private const val ASSETS = "ocr"

        /** A pixel's. */
        private const val BYTES = 4

        /** `OEM_LSTM_ONLY`. */
        private const val LSTM = 1

        /**
         * `TessBaseAPI::Init(const char *data, int data_size, const char *language, OcrEngineMode, char **configs,
         * int configs_size, const std::vector<std::string> *vars_vec, const std::vector<std::string> *vars_values,
         * bool set_only_non_debug_params, FileReader)`: the only one that takes two languages without a folder.
         * The C interface leaves it out, so it's called by its C++ name, the same in every 64-bit build of 4.8.0.
         */
        private const val INIT = "_ZN9tesseract11TessBaseAPI4InitEPKciS2_NS_13OcrEngineModeEPPciPKNSt6__ndk16vectorINS6_12basic_string" +
            "IcNS6_11char_traitsIcEENS6_9allocatorIcEEEENSB_ISD_EEEESH_bPFbS2_PNS7_IcSC_EEE"

        /** `operator new(size_t)`, the library's own: it frees the word data with its `delete`. */
        private const val NEW = "_Znwm"

        /** Null when there's no library for this processor, or it can't take the word data. */
        fun load(assets: AssetManager): Tesseract? {
            val lib = try {
                NativeLibrary.getInstance("tesseract")
            } catch (_: LinkageError) {
                return null
            }
            val api = lib.getFunction("TessBaseAPICreate").invokePointer(emptyArray()) ?: return null
            val data = WordData { name, into -> if (read(assets, name.getString(0).substringAfterLast('/'), lib, into)) 1 else 0 }
            val none: Byte = 0
            val failed = lib.getFunction(INIT).invokeInt(arrayOf(api, null, 0, "eng+deu", LSTM, null, 0, null, null, none, data))
            if (failed != 0) return null
            // Tells ink from paper by what's around it (Sauvola): by one limit for the whole picture,
            // the default, a photo with a shadow across it has no words at all.
            lib.getFunction("TessBaseAPISetVariable").invokeInt(arrayOf(api, "thresholding_method", "2"))
            return Tesseract(lib, api)
        }

        private fun read(assets: AssetManager, name: String, lib: NativeLibrary, into: Pointer): Boolean {
            val bytes = try {
                assets.open("$ASSETS/$name").use { it.readBytes() }
            } catch (_: IOException) {
                return false
            }
            // An empty vector (Tesseract makes one for this call) is three null pointers: its start, its end and the end of its room.
            val pointer = Native.POINTER_SIZE.toLong()
            if ((0L..2L).any { into.getPointer(it * pointer) != null }) return false
            val size = bytes.size.toLong()
            val at = lib.getFunction(NEW).invokePointer(arrayOf(size)) ?: return false
            at.write(0, bytes, 0, bytes.size)
            into.setPointer(0, at)
            into.setPointer(pointer, at.share(size))
            into.setPointer(2 * pointer, at.share(size))
            return true
        }
    }
}
