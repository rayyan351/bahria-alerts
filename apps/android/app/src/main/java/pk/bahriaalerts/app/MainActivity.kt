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
 * (bahriaalerts://connect?key=…&origin=…), then helps put the widget on the home screen.
 */
class MainActivity : Activity() {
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
        Store.connect(this, key)
        RefreshWorker.schedule(this)
        RefreshWorker.now(this)
        Toast.makeText(this, getString(R.string.connected_toast), Toast.LENGTH_SHORT).show()
    }

    private fun render() {
        val connected = Store.key(this) != null
        val status = findViewById<TextView>(R.id.status)
        val explain = findViewById<TextView>(R.id.explain)
        val pin = findViewById<Button>(R.id.pin)
        val connect = findViewById<Button>(R.id.connect)
        val disconnect = findViewById<Button>(R.id.disconnect)

        status.text = getString(if (connected) R.string.status_connected else R.string.status_not_connected)
        status.setTextColor(getColor(if (connected) R.color.leaf else R.color.margin))
        explain.text = getString(if (connected) R.string.explain_connected else if (Store.wasRevoked(this)) R.string.explain_revoked else R.string.explain_not_connected)

        val canPin = AppWidgetManager.getInstance(this).isRequestPinAppWidgetSupported
        pin.visibility = if (connected && canPin) View.VISIBLE else View.GONE
        connect.visibility = if (connected) View.GONE else View.VISIBLE
        disconnect.visibility = if (connected) View.VISIBLE else View.GONE

        pin.setOnClickListener {
            AppWidgetManager.getInstance(this).requestPinAppWidget(ComponentName(this, TodayWidgetReceiver::class.java), null, null)
        }
        connect.setOnClickListener { open("${BuildConfig.APP_ORIGIN}/settings#widget") }
        findViewById<Button>(R.id.openApp).setOnClickListener { open("${BuildConfig.APP_ORIGIN}/today") }
        disconnect.setOnClickListener {
            Store.disconnect(this)
            RefreshWorker.now(this)
            render()
        }
    }

    private fun open(url: String) = startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
}
