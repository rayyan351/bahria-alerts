package pk.bahriaalerts.app

import java.net.HttpURLConnection
import java.net.URL

sealed interface FetchResult {
    data class Ok(val json: String) : FetchResult
    /** The key was revoked (or the account deleted): connect again from Settings. */
    data object NotConnected : FetchResult
    data class Failed(val message: String) : FetchResult
}

/** The one request the app makes: the Today card, authorised by the widget key. */
object Api {
    private val KEY = Regex("^bawk_[A-Za-z0-9_-]{43}$")

    fun isValidKey(key: String) = KEY.matches(key)

    fun fetchToday(key: String): FetchResult {
        val conn = (URL("${BuildConfig.APP_ORIGIN}/api/widget/today").openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Authorization", "Bearer $key")
            setRequestProperty("Accept", "application/json")
        }
        return try {
            when (conn.responseCode) {
                200 -> FetchResult.Ok(conn.inputStream.bufferedReader().use { it.readText() })
                401 -> FetchResult.NotConnected
                else -> FetchResult.Failed("Server said ${conn.responseCode}")
            }
        } catch (e: Exception) {
            FetchResult.Failed("No connection")
        } finally {
            conn.disconnect()
        }
    }
}
