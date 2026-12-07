pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        mavenCentral()
        google()
        // Visa Acceptance Devices: Tap to Pay on Android SDK (only the io.payworks group).
        maven {
            setUrl("https://repo.visa.com/mpos-releases/")
            content { includeGroup("io.payworks") }
        }
    }
}

rootProject.name = "SmartPOS Tap"
include(":app")
