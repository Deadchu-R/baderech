package com.baderech.auto

import android.content.Intent
import androidx.car.app.CarAppService
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.validation.HostValidator

/**
 * Entry point for Android Auto Navigation templates (Jetpack Car App Library).
 * Requires Android Studio / Gradle to build and Google Play Navigation review for non-dev cars.
 */
class BaderechCarAppService : CarAppService() {
    override fun createHostValidator(): HostValidator {
        // Production builds should use ALLOW_ALL_HOSTS_VALIDATOR only in debug;
        // restrict to Google's signed Android Auto hosts via R.array.hosts_allowlist_sample for release.
        return HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
    }

    override fun onCreateSession(): Session {
        return object : Session() {
            override fun onCreateScreen(intent: Intent): Screen {
                return NavigationScreen(carContext)
            }
        }
    }
}
