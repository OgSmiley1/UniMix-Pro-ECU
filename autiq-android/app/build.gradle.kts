import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// PRO ships the web code in ../../autiq-pro/web instead of the Vite build:
//   gradle :app:assembleDebug -Ppro
val pro = project.hasProperty("pro")

android {
    namespace = "com.autiq.garage"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.autiq.garage"
        minSdk = 23
        targetSdk = 34
        versionCode = if (pro) 12 else 5
        versionName = if (pro) "0.5.4" else "0.4.1"
        resValue("string", "app_name", if (pro) "AutiQ Garage PRO" else "AutiQ Garage")
        resourceConfigurations += listOf("en")
    }

    buildFeatures {
        resValues = true
        viewBinding = false
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources.excludes += setOf("META-INF/LICENSE*", "META-INF/NOTICE*")
    }

    // The web UI is copied in from ../../../dist at build time by the
    // syncWeb task registered below, so a fresh APK always ships the
    // latest Vite production bundle.
    sourceSets.getByName("main") {
        assets.srcDirs("src/main/assets")
    }
}

// Pull the Vite build into assets/web/ before resources are merged. This
// keeps the Android project self-contained but always in sync with the
// web code — no manual copy step.
val syncWeb = tasks.register<Copy>("syncWeb") {
    val distDir = rootProject.projectDir.parentFile.resolve(if (pro) "autiq-pro/web" else "dist")
    val outDir = project.file("src/main/assets/web")
    from(distDir)
    into(outDir)
    doFirst {
        if (!distDir.exists()) {
            throw GradleException(
                "Web build not found at ${distDir.absolutePath}. " +
                    "Run `npm run build` at the repo root first."
            )
        }
        outDir.deleteRecursively()
        outDir.mkdirs()
    }
}

tasks.named("preBuild") {
    dependsOn(syncWeb)
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
