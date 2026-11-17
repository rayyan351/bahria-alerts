package pk.bahriaalerts.app

import java.net.HttpURLConnection
import java.net.URL

sealed interface FetchResult {
    data class Ok(val json: String) : FetchResult
    /** The key was revoked (or the account deleted): connect again from Settings. */
    data object NotConnected : FetchResult
    data class Failed(val message: String) : FetchResult
}

/** The app's two requests: the Today card, and forgetting its own key. Both authorised by the widget key. */
object Api {
    private val KEY = Regex("^bawk_[A-Za-z0-9_-]{43}$")

    fun isValidKey(key: String) = KEY.matches(key)

    private fun open(path: String, key: String, method: String) =
        (URL("${BuildConfig.APP_ORIGIN}$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 20_000
            useCaches = false
            setRequestProperty("Authorization", "Bearer $key")
            setRequestProperty("Accept", "application/json")
        }

    fun fetchToday(key: String): FetchResult {
        val conn = open("/api/widget/today", key, "GET")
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

    /** Hands the server this phone's Firebase token. True once it is saved. */
    fun putPushToken(key: String, token: String): Boolean {
        val conn = open("/api/widget/push-token", key, "PUT")
        return try {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            val body = org.json.JSONObject().put("token", token).toString()
            conn.outputStream.use { it.write(body.toByteArray()) }
            conn.responseCode in 200..299
        } catch (e: Exception) {
            false
        } finally {
            conn.disconnect()
        }
    }

    /** True once the server has forgotten the key (or never knew it). */
    fun revoke(key: String): Boolean {
        val conn = open("/api/widget/key", key, "DELETE")
        return try {
            conn.responseCode.let { it in 200..299 || it == 401 }
        } catch (e: Exception) {
            false
        } finally {
            conn.disconnect()
        }
    }
}
