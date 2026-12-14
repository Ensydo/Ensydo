# JNA finds its classes and the bindings' callbacks by reflection (its own rules).
-dontwarn java.awt.**
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { public *; }
# UniFFI's generated bindings: JNA reads their interface's method names and structures' fields.
-keep class uniffi.** { *; }
