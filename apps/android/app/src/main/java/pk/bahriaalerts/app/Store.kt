package pk.bahriaalerts.app

import android.content.Context

/**
 * What the app keeps on the phone, in app-private storage (backups are off in the manifest):
 * the widget key, the last card the server sent, and when it was fetched.
 */
object Store {
    private fun prefs(c: Context) = c.getSharedPreferences("bahria_alerts", Context.MODE_PRIVATE)

    fun key(c: Context): String? = prefs(c).getString("key", null)

    fun connect(c: Context, key: String) {
        prefs(c).edit().putString("key", key).remove("card").remove("error").putBoolean("revoked", false).apply()
    }

    /** Forgets the key. `revoked`: the server refused it, so the widget asks to connect again. */
    fun disconnect(c: Context, revoked: Boolean = false) {
        prefs(c).edit().remove("key").remove("card").remove("error").putBoolean("revoked", revoked).apply()
    }

    fun wasRevoked(c: Context): Boolean = prefs(c).getBoolean("revoked", false)

    fun card(c: Context): String? = prefs(c).getString("card", null)

    fun fetchedAt(c: Context): Long = prefs(c).getLong("fetchedAt", 0L)

    fun saveCard(c: Context, json: String, at: Long) {
        prefs(c).edit().putString("card", json).putLong("fetchedAt", at).remove("error").apply()
    }

    fun error(c: Context): String? = prefs(c).getString("error", null)

    fun setError(c: Context, message: String) {
        prefs(c).edit().putString("error", message).apply()
    }
}
