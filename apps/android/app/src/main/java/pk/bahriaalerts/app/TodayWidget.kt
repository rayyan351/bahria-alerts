package pk.bahriaalerts.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ColumnScope
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider as GlanceColor
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/* The exercise-copy colours of the web app (apps/web/DESIGN.md), with a night version for dark mode. */
private val Paper = ColorProvider(day = Color(0xFFF4F6FB), night = Color(0xFF111A3A))
private val Ink = ColorProvider(day = Color(0xFF1A2A6C), night = Color(0xFFE6ECFA))
private val InkSoft = ColorProvider(day = Color(0xFF4A5A96), night = Color(0xFFAEB9E0))
private val Red = ColorProvider(day = Color(0xFFD63B2F), night = Color(0xFFFF7A6E))
private val Green = ColorProvider(day = Color(0xFF1F8A5E), night = Color(0xFF55D6A0))
private val Highlight = ColorProvider(day = Color(0xFFFFF0A0), night = Color(0xFF3B3820))
private val Rule = ColorProvider(day = Color(0xFFCBD8F0), night = Color(0xFF2A3766))

/* Class days are Karachi days, whatever the phone's own time zone. */
private val KARACHI: ZoneId = ZoneId.of("Asia/Karachi")
private val DAY_LABEL: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE d MMM", Locale.ENGLISH)
private fun karachiDay(ms: Long) = Instant.ofEpochMilli(ms).atZone(KARACHI).toLocalDate()

/** A refresh that hasn't finished in this long has died; stop saying "Updating". */
private const val REFRESH_TIMEOUT_MS = 90_000L

private fun style(color: GlanceColor, size: Int, bold: Boolean = false) =
    TextStyle(color = color, fontSize = size.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)

/** The home-screen card: today's classes, whether each was marked, hours left to miss. */
class TodayWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val state = Store.state(context)
        provideContent {
            val s by state.collectAsState()
            Content(s)
        }
    }
}

class TodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TodayWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        RefreshWorker.schedule(context)
        RefreshWorker.now(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        RefreshWorker.cancel(context)
    }
}

/** The refresh button: fetch now. */
class RefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        Store.setRefreshing(context, true)
        RefreshWorker.now(context)
    }
}

private fun openUrl(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

/** Tapping the card opens our own Today page, never anywhere else. */
private fun appUrl(card: Card?) = card?.appUrl?.takeIf { it.startsWith("${BuildConfig.APP_ORIGIN}/") } ?: "${BuildConfig.APP_ORIGIN}/today"

@Composable
private fun Content(s: Snapshot) {
    val now = System.currentTimeMillis()
    val card = remember(s.card) { s.card?.let(::parseCard) }
    // A card from an earlier day is not today's: never show yesterday's classes as today.
    val fresh = card != null && karachiDay(s.fetchedAt) == karachiDay(now)
    val refreshing = s.refreshingSince > 0 && now - s.refreshingSince < REFRESH_TIMEOUT_MS
    val open = if (s.connected) actionStartActivity(openUrl(appUrl(card))) else actionStartActivity<MainActivity>()

    Column(
        modifier = GlanceModifier.fillMaxSize().background(Paper).cornerRadius(22.dp).padding(horizontal = 14.dp, vertical = 12.dp).clickable(open),
    ) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Today", style = style(Ink, 17, bold = true))
            Spacer(GlanceModifier.width(8.dp))
            Text(DAY_LABEL.format(Instant.ofEpochMilli(now).atZone(KARACHI)), style = style(Red, 13, bold = true), maxLines = 1, modifier = GlanceModifier.defaultWeight())
            if (s.connected) {
                Image(
                    provider = ImageProvider(R.drawable.ic_refresh),
                    contentDescription = "Refresh",
                    colorFilter = ColorFilter.tint(Ink),
                    modifier = GlanceModifier.size(36.dp).padding(6.dp).cornerRadius(18.dp).clickable(actionRunCallback<RefreshAction>()),
                )
            }
        }
        Spacer(GlanceModifier.height(6.dp))

        when {
            !s.connected -> Message(
                if (s.revoked) "This widget was disconnected." else "Not connected yet.",
                "Tap here to open Bahria Alerts and connect it.",
            )
            !fresh -> when {
                refreshing || s.error == null -> Message("Loading your day…", if (refreshing) null else "Tap the arrow if it takes long.")
                else -> Message("Couldn't load today's classes.", "Check your internet, then tap the arrow.")
            }
            !card!!.hasTimetable -> Message("Your timetable is on its way.", "It appears after your next check.")
            else -> Day(
                card,
                now,
                when {
                    refreshing -> "Updating…"
                    s.error != null -> "Couldn't update just now. Tap the arrow to try again."
                    card.checkedLabel != null -> "Attendance checked at ${card.checkedLabel}"
                    else -> null
                },
            )
        }
    }
}

@Composable
private fun Message(title: String, hint: String?) {
    Column(modifier = GlanceModifier.fillMaxWidth().padding(top = 4.dp)) {
        Text(title, style = style(Ink, 14, bold = true))
        if (hint != null) Text(hint, style = style(InkSoft, 12))
    }
}

@Composable
private fun ColumnScope.Day(card: Card, now: Long, footer: String?) {
    val remaining = card.classes.count { it.end > now }
    LazyColumn(modifier = GlanceModifier.fillMaxWidth().defaultWeight()) {
        if (card.classes.isEmpty()) {
            item { Message("No classes today.", null) }
        }
        items(card.classes, itemId = { it.start }) { c -> ClassRow(c, now) }
        if (remaining == 0 && card.nextLabel != null && card.next.isNotEmpty()) {
            item {
                Text(card.nextLabel, style = style(Red, 13, bold = true), modifier = GlanceModifier.padding(top = 8.dp, bottom = 2.dp))
            }
            items(card.next, itemId = { it.startLabel.hashCode().toLong() * 31 + it.title.hashCode() }) { n ->
                Row(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 3.dp)) {
                    Text(n.startLabel, style = style(Ink, 12, bold = true), modifier = GlanceModifier.width(62.dp))
                    Text(n.title, style = style(InkSoft, 12), maxLines = 1)
                }
            }
        }
    }
    if (footer != null) {
        Text(footer, style = style(InkSoft, 10), maxLines = 1, modifier = GlanceModifier.padding(top = 4.dp))
    }
}

@Composable
private fun ClassRow(c: CardClass, now: Long) {
    val onNow = now in c.start until c.end
    val done = now >= c.end
    Column(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Row(
            modifier = GlanceModifier.fillMaxWidth().background(if (onNow) Highlight else Paper).cornerRadius(10.dp).padding(horizontal = 6.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(c.startLabel, style = style(if (done) InkSoft else Ink, 12, bold = true), modifier = GlanceModifier.width(58.dp))
            Column(modifier = GlanceModifier.defaultWeight()) {
                Text(c.title, style = style(if (done) InkSoft else Ink, 13, bold = true), maxLines = 1)
                val sub = listOfNotNull(c.room?.let { "Room $it" }, c.allowance).joinToString("   ")
                if (sub.isNotEmpty()) {
                    Text(sub, style = style(if (c.allowanceState == "over" || c.allowanceState == "edge") Red else InkSoft, 11), maxLines = 1)
                }
            }
            Spacer(GlanceModifier.width(6.dp))
            Status(c, onNow, done)
        }
        Box(modifier = GlanceModifier.fillMaxWidth().height(1.dp).background(Rule)) {}
    }
}

@Composable
private fun Status(c: CardClass, onNow: Boolean, done: Boolean) {
    val (text, color) = when {
        c.mark == "present" -> "Present ✓" to Green
        c.mark == "absent" -> "Absent ✗" to Red
        c.mark == "mixed" -> "Part ✓" to Ink
        onNow -> "On now" to Red
        done -> "Not marked" to InkSoft
        else -> "Later" to InkSoft
    }
    Text(text, style = style(color, 12, bold = true), maxLines = 1)
}
