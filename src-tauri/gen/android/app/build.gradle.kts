import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// 自用发布签名：keystore.properties 与 keystore/ 均已 gitignore。
// 文件不在时回退为不签名（方便在别的机器上只跑 debug）。
val keystoreProperties = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}
val hasReleaseKeystore = keystoreProperties.containsKey("storeFile")

// 通过环境变量区分 beta 构建：独立 applicationId，可与正式版在同一台手机共存
val isBetaBuild = System.getenv("QINGJI_BETA") == "1"

android {
    compileSdk = 36
    namespace = "app.qingji.notes"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        manifestPlaceholders["appLabel"] = if (isBetaBuild) "QNote Beta" else "QNote"
        applicationId = if (isBetaBuild) "app.qingji.notes.beta" else "app.qingji.notes"
        minSdk = 24
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        ndk {
            // 不额外产出 native 调试符号包
            debugSymbolLevel = "none"
        }
    }
    androidResources {
        // 仅保留中英文系统资源，裁剪 AndroidX / Material 数十种未使用语言包
        localeFilters += listOf("zh", "en")
    }
    packaging {
        jniLibs {
            // 压缩 APK 内的 native .so 库，大幅减小安装包体积且不影响运行功能
            useLegacyPackaging = true
        }
    }
    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            // 不再保留 native 调试符号：Rust debug 库带符号时有 180MB，
            // 关掉后 AGP 会在 strip 任务里剥离，APK 可压到几十 MB。
            isJniDebuggable = false
            isMinifyEnabled = false
            isShrinkResources = false
        }
        getByName("release") {
            optimization {
               enable = true
            }
            // R8 裁剪未使用代码与资源，release 包因此能降到十几 MB
            isShrinkResources = true
            if (hasReleaseKeystore) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
