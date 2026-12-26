package com.baderech.auto

import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.CarColor
import androidx.car.app.model.DateTimeWithZone
import androidx.car.app.model.Distance
import androidx.car.app.model.Template
import androidx.car.app.navigation.model.Maneuver
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.navigation.model.RoutingInfo
import androidx.car.app.navigation.model.Step
import androidx.car.app.navigation.model.TravelEstimate
import java.util.TimeZone

/**
 * Starter NavigationTemplate screen for Android Auto.
 * Ready to be connected to Valhalla he-IL maneuvers + live GPS location + Car App Surface map rendering.
 */
class NavigationScreen(carContext: CarContext) : Screen(carContext) {
    private var voiceMuted = false
    private var currentStopIndex = 0
    private val stops = listOf("עצירה 1 — דני", "עצירה 2 — נועה", "יעד סופי")

    override fun onGetTemplate(): Template {
        val currentTarget = stops.getOrElse(currentStopIndex) { "יעד סופי" }

        val maneuver = Maneuver.Builder(Maneuver.TYPE_TURN_NORMAL_RIGHT)
            .build()

        val step = Step.Builder("פנה ימינה לכיוון $currentTarget")
            .setManeuver(maneuver)
            .setCue("בדרך")
            .build()

        val routingInfo = RoutingInfo.Builder()
            .setCurrentStep(step, Distance.create(0.4, Distance.UNIT_KILOMETERS))
            .build()

        val eta = DateTimeWithZone.create(
            System.currentTimeMillis() + 12 * 60 * 1000L,
            TimeZone.getDefault()
        )
        val travelEstimate = TravelEstimate.Builder(
            Distance.create(4.2, Distance.UNIT_KILOMETERS),
            eta
        )
            .setRemainingTimeSeconds(12 * 60L)
            .setRemainingTimeColor(CarColor.GREEN)
            .build()

        val actionStrip = ActionStrip.Builder()
            .addAction(
                Action.Builder()
                    .setTitle(if (voiceMuted) "הפעל קול" else "השתק")
                    .setOnClickListener {
                        voiceMuted = !voiceMuted
                        invalidate()
                    }
                    .build()
            )
            .addAction(
                Action.Builder()
                    .setTitle(if (currentStopIndex < stops.lastIndex) "נאסף · הבא" else "סיום")
                    .setOnClickListener {
                        if (currentStopIndex < stops.lastIndex) {
                            currentStopIndex++
                            invalidate()
                        } else {
                            carContext.finishCarApp()
                        }
                    }
                    .build()
            )
            .build()

        return NavigationTemplate.Builder()
            .setNavigationInfo(routingInfo)
            .setDestinationTravelEstimate(travelEstimate)
            .setActionStrip(actionStrip)
            .setBackgroundColor(CarColor.PRIMARY)
            .build()
    }
}
