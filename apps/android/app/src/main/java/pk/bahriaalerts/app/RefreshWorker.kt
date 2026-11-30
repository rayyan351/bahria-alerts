package pk.bahriaalerts.app

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

/** Fetches the Today card and redraws every widget. Runs about every 30 minutes, and on demand. */
class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val c = applicationContext
        try {
            val key = Store.key(c)
            if (key != null) {
                when (val r = withContext(Dispatchers.IO) { Api.fetchToday(key) }) {
                    is FetchResult.Ok -> {
                        Store.saveCard(c, r.json, System.currentTimeMillis())
                        RedrawWorker.scheduleToday(c, r.json)
                        // Make sure the server can wake this widget the instant a mark is found.
                        withContext(Dispatchers.IO) { Push.ensureRegistered(c) }
                    }
                    FetchResult.NotConnected -> Store.disconnect(c, revoked = true)
                    is FetchResult.Failed -> Store.setError(c, r.message)
                }
            }
        } finally {
            Store.setRefreshing(c, false)
        }
        TodayWidget().updateAll(c)
        return Result.success()
    }

    companion object {
        private const val PERIODIC = "today-periodic"
        private const val NOW = "today-now"

        fun schedule(c: Context) {
            val work = PeriodicWorkRequestBuilder<RefreshWorker>(30, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, work)
        }

        /**
         * Fetch right away. No network requirement: offline, it fails at once and the widget says so,
         * instead of sitting on "Updating" until a connection appears. A second tap while one is
         * running is ignored rather than cancelling it.
         */
        fun now(c: Context) {
            val work = OneTimeWorkRequestBuilder<RefreshWorker>().build()
            WorkManager.getInstance(c).enqueueUniqueWork(NOW, ExistingWorkPolicy.KEEP, work)
        }

        fun cancel(c: Context) {
            WorkManager.getInstance(c).cancelUniqueWork(PERIODIC)
        }
    }
}

/**
 * Redraws the widget at a class's start or end, so "On now" and "Next class" follow the clock
 * between fetches (which come about every 30 minutes). No network, no fetch: only a redraw.
 */
class RedrawWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        Store.redraw(applicationContext)
        TodayWidget().updateAll(applicationContext)
        return Result.success()
    }

    companion object {
        /** One unique job per moment (KEEP), so the fetch every 30 minutes never piles up copies. */
        fun scheduleToday(c: Context, json: String) {
            val card = parseCard(json) ?: return
            val now = System.currentTimeMillis()
            val wm = WorkManager.getInstance(c)
            for (at in card.classes.flatMap { listOf(it.start, it.end) }.filter { it > now }.distinct()) {
                val work = OneTimeWorkRequestBuilder<RedrawWorker>().setInitialDelay(at - now + 2_000, TimeUnit.MILLISECONDS).build()
                wm.enqueueUniqueWork("redraw-$at", ExistingWorkPolicy.KEEP, work)
            }
        }
    }
}

/** Tells the server to forget a key this phone no longer uses. Retries until it gets through. */
class RevokeWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val key = inputData.getString(KEY) ?: return Result.success()
        if (!Api.isValidKey(key)) return Result.success()
        val done = withContext(Dispatchers.IO) { Api.revoke(key) }
        return if (done || runAttemptCount >= 8) Result.success() else Result.retry()
    }

    companion object {
        private const val KEY = "key"

        fun enqueue(c: Context, key: String) {
            val work = OneTimeWorkRequestBuilder<RevokeWorker>()
                .setInputData(workDataOf(KEY to key))
                .setConstraints(online)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(c).enqueue(work)
        }
    }
}
