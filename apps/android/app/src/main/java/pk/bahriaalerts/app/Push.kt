package pk.bahriaalerts.app

import android.app.Application
import android.content.Context
import androidx.glance.appwidget.updateAll
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.runBlocking
import java.util.concurrent.TimeUnit

/**
 * Instant widget refresh. When the checker finds an attendance mark it sends this phone a silent
 * Firebase message ("refresh", nothing else), and the app fetches its card at once.
 *
 * Firebase settings come from apps/android/app/google-services.json at build time (see README).
 * Without that file the app is built without them: everything works, the widget just refreshes
 * on its own every 30 minutes.
 */
object Push {
    val enabled get() = BuildConfig.FCM_APP_ID.isNotEmpty()

    fun init(c: Context) {
        if (!enabled || FirebaseApp.getApps(c).isNotEmpty()) return
        FirebaseApp.initializeApp(
            c,
            FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FCM_APP_ID)
                .setApiKey(BuildConfig.FCM_API_KEY)
                .setProjectId(BuildConfig.FCM_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
                .build(),
        )
    }

    /**
     * Tells our server this phone's Firebase token, once per key and token. Blocking: call it
     * from a background thread (RefreshWorker, the messaging service). Never throws.
     */
    fun ensureRegistered(c: Context, knownToken: String? = null) {
        if (!enabled) return
        val key = Store.key(c) ?: return
        try {
            init(c)
            val token = knownToken ?: Tasks.await(FirebaseMessaging.getInstance().token, 10, TimeUnit.SECONDS)
            if (Store.pushRegistered(c) == "$key|$token") return
            if (Api.putPushToken(key, token)) Store.setPushRegistered(c, "$key|$token")
        } catch (e: Exception) {
            // No Google Play services, offline, or slow: the next refresh tries again.
        }
    }
}

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Push.init(this)
    }
}

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Push.ensureRegistered(applicationContext, token)
    }

    /** Runs on a background thread, with about 20 seconds to work: plenty for one small request. */
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["t"] != "refresh") return
        val c = applicationContext
        val key = Store.key(c) ?: return
        when (val r = Api.fetchToday(key)) {
            is FetchResult.Ok -> Store.saveCard(c, r.json, System.currentTimeMillis())
            FetchResult.NotConnected -> Store.disconnect(c, revoked = true)
            is FetchResult.Failed -> {
                RefreshWorker.now(c) // try again as soon as it can
                return
            }
        }
        runBlocking { TodayWidget().updateAll(c) }
    }
}
