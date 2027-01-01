package com.example.attendtrack

import android.Manifest
import android.app.ActivityManager
import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.pravera.flutter_foreground_task.models.ForegroundServiceAction
import com.pravera.flutter_foreground_task.models.ForegroundServiceStatus
import com.pravera.flutter_foreground_task.service.ForegroundService

class AttendTrackApplication : Application() {
    override fun onCreate() {
        super.onCreate()

        // Android closes the app when a location permission is removed, then restarts
        // tracking. Without the permission that restart crashes the app, so tracking is
        // marked as stopped first. This runs before the tracking service starts.
        if (!isGranted(Manifest.permission.ACCESS_FINE_LOCATION) &&
            !isGranted(Manifest.permission.ACCESS_COARSE_LOCATION)
        ) {
            ForegroundServiceStatus.setData(this, ForegroundServiceAction.API_STOP)
        }

        Handler(Looper.getMainLooper()).postDelayed(::startStuckTracking, 5000)
    }

    /**
     * When the app is swiped away and killed at the same moment, Android brings the
     * tracking service back but never tells it to start. Nothing is recorded then,
     * although the notification is still shown.
     */
    private fun startStuckTracking() {
        val manager = getSystemService(ActivityManager::class.java)
        @Suppress("DEPRECATION") // Still returns the app's own services.
        val exists = manager.getRunningServices(Int.MAX_VALUE)
            .any { it.service == ComponentName(this, ForegroundService::class.java) }
        if (!exists || ForegroundService.isRunningServiceState.value) return

        Log.w("AttendTrack", "Tracking was brought back without being started.")
        // A service that was stopped on purpose only gets the chance to finish.
        if (!ForegroundServiceStatus.getData(this).isCorrectlyStopped()) {
            ForegroundServiceStatus.setData(this, ForegroundServiceAction.RESTART)
        }
        try {
            startService(Intent(this, ForegroundService::class.java))
        } catch (e: RuntimeException) {
            // Android refused; tracking starts again when the app is opened.
            Log.w("AttendTrack", "Tracking could not be started.", e)
        }
    }

    private fun isGranted(permission: String) =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
}
