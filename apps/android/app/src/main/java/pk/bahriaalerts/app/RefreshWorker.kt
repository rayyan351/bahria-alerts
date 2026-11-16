package pk.bahriaalerts.app

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/** Fetches the Today card and redraws every widget. Runs about every 30 minutes, and on demand. */
class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext
        val key = Store.key(c)
        if (key != null) {
            when (val r = withContext(Dispatchers.IO) { Api.fetchToday(key) }) {
                is FetchResult.Ok -> Store.saveCard(c, r.json, System.currentTimeMillis())
                FetchResult.NotConnected -> Store.disconnect(c, revoked = true)
                is FetchResult.Failed -> Store.setError(c, r.message)
            }
        }
        TodayWidget().updateAll(c)
        return Result.success()
    }

    companion object {
        private const val PERIODIC = "today-periodic"
        private const val NOW = "today-now"
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(c: Context) {
            val work = PeriodicWorkRequestBuilder<RefreshWorker>(30, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, work)
        }

        fun now(c: Context) {
            val work = OneTimeWorkRequestBuilder<RefreshWorker>().setConstraints(online).build()
            WorkManager.getInstance(c).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, work)
        }

        fun cancel(c: Context) {
            WorkManager.getInstance(c).cancelUniqueWork(PERIODIC)
        }
    }
}
