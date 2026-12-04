package pk.bahriaalerts.app

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.TextView
import android.widget.Toast

/**
 * The app's one screen. Mostly it receives the connect link from the web app's Settings
 * (bahriaalerts://connect?key=…&origin=…), then puts the widget on the home screen.
 */
class MainActivity : Activity() {
    private val widgets get() = ComponentName(this, TodayWidgetReceiver::class.java)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        handleLink(intent)
        render()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
        render()
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun widgetPlaced() = AppWidgetManager.getInstance(this).getAppWidgetIds(widgets).isNotEmpty()

    private fun canPin() = AppWidgetManager.getInstance(this).isRequestPinAppWidgetSupported

    private fun pin() {
        AppWidgetManager.getInstance(this).requestPinAppWidget(widgets, null, null)
    }

    /** Accepts a connect link only for our own server and a well-formed key. */
    private fun handleLink(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme != "bahriaalerts" || uri.host != "connect") return
        val key = uri.getQueryParameter("key").orEmpty()
        val origin = uri.getQueryParameter("origin").orEmpty().trimEnd('/')
        intent.data = null
        if (origin != BuildConfig.APP_ORIGIN || !Api.isValidKey(key)) {
            Toast.makeText(this, getString(R.string.link_refused), Toast.LENGTH_LONG).show()
            return
        }
        val old = Store.key(this)
        if (old == key) return // the same link opened twice
        Store.connect(this, key)
        // Connecting again replaces this phone's old key: tell the server to forget it, so Settings
        // doesn't list the same phone twice.
        if (old != null) RevokeWorker.enqueue(this, old)
        RefreshWorker.schedule(this)
        RefreshWorker.now(this)
        Toast.makeText(this, getString(R.string.connected_toast), Toast.LENGTH_SHORT).show()
        // The last step, offered straight away: the phone asks "Add widget?" with a preview.
        if (!widgetPlaced() && canPin()) window.decorView.post { pin() }
    }

    private fun render() {
        val connected = Store.key(this) != null
        val placed = connected && widgetPlaced()
        val status = findViewById<TextView>(R.id.status)
        val explain = findViewById<TextView>(R.id.explain)
        val pinButton = findViewById<Button>(R.id.pin)
        val placedNote = findViewById<TextView>(R.id.placed)
        val manual = findViewById<TextView>(R.id.manual)
        val connect = findViewById<Button>(R.id.connect)
        val disconnect = findViewById<Button>(R.id.disconnect)

        status.text = getString(if (connected) R.string.status_connected else R.string.status_not_connected)
        status.setTextColor(getColor(if (connected) R.color.good else R.color.bad))
        explain.text = getString(
            when {
                !connected -> if (Store.wasRevoked(this)) R.string.explain_revoked else R.string.explain_not_connected
                placed -> R.string.explain_connected
                else -> R.string.explain_add_widget
            },
        )

        pinButton.visibility = if (connected && !placed && canPin()) View.VISIBLE else View.GONE
        manual.visibility = if (connected && !placed) View.VISIBLE else View.GONE
        manual.text = getString(if (canPin()) R.string.manual_steps_or else R.string.manual_steps)
        placedNote.visibility = if (placed) View.VISIBLE else View.GONE
        connect.visibility = if (connected) View.GONE else View.VISIBLE
        disconnect.visibility = if (connected) View.VISIBLE else View.GONE
        findViewById<Button>(R.id.customize).setOnClickListener { startActivity(Intent(this, CustomizeActivity::class.java)) }

        pinButton.setOnClickListener { pin() }
        connect.setOnClickListener { open("${BuildConfig.APP_ORIGIN}/settings#widget") }
        findViewById<Button>(R.id.openApp).setOnClickListener { open("${BuildConfig.APP_ORIGIN}/today") }
        disconnect.setOnClickListener {
            Store.key(this)?.let { RevokeWorker.enqueue(this, it) }
            Store.disconnect(this)
            RefreshWorker.now(this) // redraws the widget as "Not connected"
            render()
        }
    }

    private fun open(url: String) = startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
}
