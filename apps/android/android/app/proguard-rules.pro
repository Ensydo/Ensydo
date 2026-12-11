# R8 for the phone app's release build (H6vVqIFq). Capacitor (plugins and their @PluginMethods),
# AndroidX (WorkManager's workers), Firebase and Play services bring their own rules, and the
# classes the manifest names (activities, services, receivers, the widget) are kept by AAPT's.
# The @JavascriptInterface methods of BackgroundRunner's bridge are kept by the default file.
# Add a rule here only for something that actually broke, with what broke.

# Stack traces with line numbers: Play Console and `retrace` map them back with the mapping file.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Exception class names reach the web code and Settings as error text (Push.kt's UnifiedPush
# error, LocalNetworkPlugin's reject): keep them readable.
-keepnames class * extends java.lang.Throwable
