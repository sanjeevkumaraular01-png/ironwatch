package com.webyne.ironwatch

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** Alert notifications from IronWatch: critical ones on a loud channel with the alarm sound. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // The IronWatch pages pick it up (IronWatchAndroid.pushToken) and register this phone
        getSharedPreferences("push", MODE_PRIVATE).edit().putString("token", token).apply()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        val critical = d["severity"] == "CRITICAL"
        ensureChannels()
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("url", d["url"] ?: "/alerts")
        }
        val pending = PendingIntent.getActivity(this, (d["tag"] ?: d["url"] ?: "").hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(this, if (critical) CRITICAL else ALERTS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(d["title"] ?: "IronWatch")
            .setContentText(d["body"] ?: "")
            .setStyle(NotificationCompat.BigTextStyle().bigText(d["body"] ?: ""))
            .setPriority(if (critical) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
            .setCategory(if (critical) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        try {
            NotificationManagerCompat.from(this).notify((d["tag"] ?: System.nanoTime().toString()).hashCode(), n)
        } catch (_: SecurityException) {
            // Notifications switched off for the app
        }
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CRITICAL) == null) {
            nm.createNotificationChannel(NotificationChannel(CRITICAL, getString(R.string.channel_critical), NotificationManager.IMPORTANCE_HIGH).apply {
                description = getString(R.string.channel_critical_desc)
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 800)
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
            })
        }
        if (nm.getNotificationChannel(ALERTS) == null) {
            nm.createNotificationChannel(NotificationChannel(ALERTS, getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH))
        }
    }

    companion object {
        const val CRITICAL = "critical"
        const val ALERTS = "alerts"
    }
}
