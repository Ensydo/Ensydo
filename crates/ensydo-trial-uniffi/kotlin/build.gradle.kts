plugins {
    // The Android app's Kotlin (apps/android/android/build.gradle).
    kotlin("jvm") version "2.4.10"
}

repositories {
    mavenCentral()
}

dependencies {
    // UniFFI's Kotlin bindings call the Rust library through JNA.
    testImplementation("net.java.dev.jna:jna:5.17.0")
    testImplementation("org.json:json:20250517")
    testImplementation(kotlin("test"))
}

// The bindings uniffi-bindgen wrote (trial-kotlin.sh), and where the Rust library is.
sourceSets["test"].kotlin.srcDir(layout.buildDirectory.dir("generated/uniffi"))

tasks.test {
    useJUnitPlatform()
    systemProperty("jna.library.path", providers.gradleProperty("rustLib").get())
    testLogging { events("passed", "failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
