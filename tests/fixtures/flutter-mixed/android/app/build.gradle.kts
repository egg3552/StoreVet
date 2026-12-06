plugins {
    id("com.android.application")
}

android {
    compileSdk = 35
    defaultConfig {
        applicationId = "com.example.flutterclean"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }
    buildTypes {
        release {
            isMinifyEnabled = true
        }
    }
}
