# R8 for the native app's release build (YAFjltcK). AndroidX and Compose bring their own rules, and
# the classes the manifest names are kept by AAPT's. Add a rule here only for something that
# actually broke, with what broke.

# Stack traces with line numbers: Play Console and `retrace` map them back with the mapping file.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# JNA (the Rust core is called through it): it finds its own classes, the callbacks and the
# structure fields by reflection, and the native side calls back into them by name
# (JNA's Android advice). The aar's libjnidispatch.so looks up these classes too.
-dontwarn java.awt.*
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }

# UniFFI's generated Kotlin (crates/ensydo-core-uniffi): the library interface proxy, the structures
# and callbacks the native library fills in or calls are matched by name and field order, so none
# of it is renamed, merged or dropped.
-keep class uniffi.** { *; }
-keepattributes InnerClasses,EnclosingMethod

# The task card's composables take about fifty parameters each. R8's optimisation of their
# arguments made the release app crash on opening a card twice: once code ART's verifier
# rejected (VerifyError), once arguments handed on in the wrong place (a MutableState where a
# function was expected, ClassCastException). Their signatures are kept as compiled; the names
# may still be shortened.
-keepclassmembers,allowobfuscation class com.ensydo.nativeapp.ui.TaskCardKt {
    *** TaskCardOverlay(...);
    *** CardContent(...);
}

# Tesseract (reading/Tesseract.kt) calls back for its word data through JNA, which looks for the
# callback's own interface: not merged into the one class that implements it.
-keep class com.ensydo.nativeapp.reading.Tesseract$WordData { *; }

# The name a panic in the Rust core is reported under (core/CoreDied.kt): readable without the mapping.
-keepnames class com.ensydo.nativeapp.core.CoreDied
