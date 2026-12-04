import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The release signing key lives outside git: apps/android/keystore.properties (see README.md).
val signing = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// Firebase (instant widget refresh): app/google-services.json from the Firebase console, gitignored.
// Without it the app builds without Firebase settings and the widget refreshes every 30 minutes.
@Suppress("UNCHECKED_CAST")
val firebase: Map<String, String> = rootProject.file("app/google-services.json").takeIf { it.exists() }?.let { f ->
    val json = JsonSlurper().parse(f) as Map<String, Any?>
    val project = json["project_info"] as Map<String, Any?>
    val client = (json["client"] as List<Map<String, Any?>>).first {
        ((it["client_info"] as Map<String, Any?>)["android_client_info"] as Map<String, Any?>)["package_name"] == "pk.bahriaalerts.app"
    }
    mapOf(
        "APP_ID" to ((client["client_info"] as Map<String, Any?>)["mobilesdk_app_id"] as String),
        "API_KEY" to (((client["api_key"] as List<Map<String, Any?>>).first())["current_key"] as String),
        "PROJECT_ID" to (project["project_id"] as String),
        "SENDER_ID" to (project["project_number"] as String),
    )
} ?: emptyMap()

android {
    namespace = "pk.bahriaalerts.app"
    compileSdk = 35

    defaultConfig {
        // Must match ANDROID_PACKAGE in apps/web/src/server/widget.ts.
        applicationId = "pk.bahriaalerts.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 8
        versionName = "1.7"
        // The only server the app talks to, and the only origin a connect link may name.
        buildConfigField("String", "APP_ORIGIN", "\"https://bahria-alerts.vercel.app\"")
        for (name in listOf("APP_ID", "API_KEY", "PROJECT_ID", "SENDER_ID")) {
            buildConfigField("String", "FCM_$name", "\"${firebase[name] ?: ""}\"")
        }
    }

    signingConfigs {
        if (signing.containsKey("storeFile")) {
            create("release") {
                storeFile = rootProject.file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.glance:glance-appwidget:1.1.1")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")

    // Unit tests run on the JVM (./gradlew testDebugUnitTest); org.json stands in for Android's.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
