package pk.bahriaalerts.app

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Everything the widget draws from, read in one go so it can be watched. */
data class Snapshot(
    val connected: Boolean,
    val revoked: Boolean,
    val card: String?,
    val fetchedAt: Long,
    val error: String?,
    /** When a refresh started (the arrow was tapped), or 0. */
    val refreshingSince: Long,
    /** When this snapshot was read. A redraw at a class's start or end changes only this, so the widget redraws with the new time. */
    val readAt: Long,
    /** How the student styled the widget (Customize widget). */
    val style: WidgetStyle,
)

/**
 * What the app keeps on the phone, in app-private storage (backups are off in the manifest):
 * the widget key, the last card the server sent, and when it was fetched.
 *
 * Every change is also published on [state], which the widget watches: a Glance widget that is
 * already on screen only redraws from state it observes, not from values read when it started.
 */
object Store {
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("bahria_alerts", Context.MODE_PRIVATE)

    @Volatile private var flow: MutableStateFlow<Snapshot>? = null

    private fun read(c: Context): Snapshot {
        val p = prefs(c)
        return Snapshot(
            connected = p.getString("key", null) != null,
            revoked = p.getBoolean("revoked", false),
            card = p.getString("card", null),
            fetchedAt = p.getLong("fetchedAt", 0L),
            error = p.getString("error", null),
            refreshingSince = p.getLong("refreshingSince", 0L),
            readAt = System.currentTimeMillis(),
            style = WidgetStyle.fromJson(p.getString("style", null)),
        )
    }

    fun state(c: Context): StateFlow<Snapshot> = flow ?: synchronized(this) {
        flow ?: MutableStateFlow(read(c)).also { flow = it }
    }

    /** SharedPreferences.apply() updates its in-memory copy at once, so this reads the new values. */
    private fun changed(c: Context) {
        (state(c) as MutableStateFlow).value = read(c)
    }

    /** Nothing stored changed, but the clock did (a class started or ended): redraw. */
    fun redraw(c: Context) = changed(c)

    fun key(c: Context): String? = prefs(c).getString("key", null)

    fun connect(c: Context, key: String) {
        prefs(c).edit().putString("key", key).remove("card").remove("error").remove("pushRegistered").putBoolean("revoked", false).apply()
        changed(c)
    }

    /** Forgets the key. `revoked`: the server refused it, so the widget asks to connect again. */
    fun disconnect(c: Context, revoked: Boolean = false) {
        prefs(c).edit().remove("key").remove("card").remove("error").remove("refreshingSince").remove("pushRegistered").putBoolean("revoked", revoked).apply()
        changed(c)
    }

    fun wasRevoked(c: Context): Boolean = prefs(c).getBoolean("revoked", false)

    fun saveCard(c: Context, json: String, at: Long) {
        prefs(c).edit().putString("card", json).putLong("fetchedAt", at).remove("error").apply()
        changed(c)
    }

    fun setError(c: Context, message: String) {
        prefs(c).edit().putString("error", message).apply()
        changed(c)
    }

    /** "key|token" last saved on the server, so the token is sent once per key and token. */
    fun pushRegistered(c: Context): String? = prefs(c).getString("pushRegistered", null)

    fun setPushRegistered(c: Context, value: String) {
        prefs(c).edit().putString("pushRegistered", value).apply()
    }

    fun style(c: Context): WidgetStyle = WidgetStyle.fromJson(prefs(c).getString("style", null))

    /** Saves the style; every widget on screen redraws with it. */
    fun setStyle(c: Context, style: WidgetStyle) {
        prefs(c).edit().putString("style", style.toJson()).apply()
        changed(c)
    }

    fun setRefreshing(c: Context, on: Boolean) {
        val e = prefs(c).edit()
        if (on) e.putLong("refreshingSince", System.currentTimeMillis()) else e.remove("refreshingSince")
        e.apply()
        changed(c)
    }
}
