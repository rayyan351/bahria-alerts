package pk.bahriaalerts.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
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
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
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
import androidx.glance.unit.ColorProvider
import java.time.Instant
import java.time.ZoneId

/*
 * One card, no scrolling: a violet section (the class on now, else the next one) above a white
 * "Today's attendance" section (each of today's classes and its mark). Colours are the web app's
 * (apps/web/src/app/globals.css). The card's 28dp corners come from the drawables of its two
 * sections, so they are rounded on Android 8 to 11 too, where cornerRadius() does nothing.
 */
private fun color(c: Long) = ColorProvider(Color(c))

private val White = color(0xFFFFFFFF)
private val WhiteSoft = color(0xDBFFFFFF) // 86%
private val Ink = color(0xFF111114)
private val Muted = color(0xFF55555F)
private val GoodText = color(0xFF16723F)
private val BadText = color(0xFFB42A0E)

/* Class days are Karachi days, whatever the phone's own time zone. */
private val KARACHI: ZoneId = ZoneId.of("Asia/Karachi")
private fun karachiDay(ms: Long) = Instant.ofEpochMilli(ms).atZone(KARACHI).toLocalDate()

/** A refresh that hasn't finished in this long has died; stop saying "Updating". */
private const val REFRESH_TIMEOUT_MS = 90_000L

/* Heights (dp) for deciding how many rows fit: the violet section, the white section's padding and header, one row, the "+N more" line. */
private const val HERO_H = 112f
private const val SHEET_FIXED_H = 52f
private const val ROW_H = 26f
private const val MORE_H = 18f
private const val MAX_ROWS = 3

/** Below this height the rows are hidden and a summary chip goes in the violet section. */
private val SMALL_BELOW = 200.dp

private fun style(color: ColorProvider, size: Int, weight: FontWeight = FontWeight.Normal) =
    TextStyle(color = color, fontSize = size.sp, fontWeight = weight)

/** The home-screen card: the class on now or next, and whether each of today's classes was marked. */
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

/** How many class rows fit under the violet section, at most three, leaving room for "+N more" when some are left out. */
private fun rowsThatFit(height: Dp, total: Int): Int {
    val room = height.value - HERO_H - SHEET_FIXED_H
    val all = minOf(total, MAX_ROWS, (room / ROW_H).toInt())
    return if (all >= total) all else maxOf(0, minOf(all, ((room - MORE_H) / ROW_H).toInt()))
}

@Composable
private fun Content(s: Snapshot) {
    val now = System.currentTimeMillis()
    val height = LocalSize.current.height
    val card = remember(s.card) { s.card?.let(::parseCard) }
    // A card from an earlier day is not today's: never show yesterday's classes as today.
    val fresh = card != null && karachiDay(s.fetchedAt) == karachiDay(now)
    val refreshing = s.refreshingSince > 0 && now - s.refreshingSince < REFRESH_TIMEOUT_MS
    val open = if (s.connected) actionStartActivity(openUrl(appUrl(card))) else actionStartActivity<MainActivity>()
    val root = GlanceModifier.fillMaxSize().cornerRadius(28.dp).clickable(open)

    val day = card?.takeIf { s.connected && fresh && it.hasTimetable }
    if (day == null) {
        val hero = when {
            !s.connected -> Hero("Bahria Alerts", if (s.revoked) "This widget was disconnected" else "Not connected yet", "Tap to open the app and connect it.")
            !fresh && (refreshing || s.error == null) -> Hero("Today", "Loading your day…", if (refreshing) null else "Tap the arrow if it takes long.")
            !fresh -> Hero("Today", "Couldn't load today's classes", "Check your internet, then tap the arrow.")
            else -> Hero("Today", "Your timetable is on its way", "It appears after your next check.")
        }
        Column(modifier = root) {
            HeroSection(hero, R.drawable.widget_hero, GlanceModifier.fillMaxSize(), refresh = s.connected, chip = null)
        }
        return
    }

    val hero = heroFor(day, now)
    val checked = when {
        refreshing -> "Updating…"
        s.error != null -> "Couldn't update"
        day.checkedLabel != null -> "Checked ${day.checkedLabel}"
        else -> null
    }

    Column(modifier = root) {
        if (height < SMALL_BELOW) {
            HeroSection(hero, R.drawable.widget_hero, GlanceModifier.fillMaxSize(), refresh = true, chip = summaryOf(day.classes)?.let { "Today: $it" })
        } else {
            HeroSection(hero, R.drawable.widget_hero_top, GlanceModifier.fillMaxWidth(), refresh = true, chip = null)
            Attendance(day.classes, checked, rowsThatFit(height, day.classes.size))
        }
    }
}

/* ---------- The violet section ---------- */

private data class Hero(val label: String, val title: String, val meta: String?)

private fun place(time: String, room: String?) = time + (room?.let { " · $it" } ?: "")

/** The class on now, else the next one today, else the first one on the next class day. */
private fun heroFor(card: Card, now: Long): Hero {
    card.classes.firstOrNull { now >= it.start && now < it.end }?.let { return Hero("Now", it.title, place(it.startLabel, it.room)) }
    card.classes.firstOrNull { it.start > now }?.let { return Hero("Next", it.title, place(it.startLabel, it.room)) }
    val next = card.next.firstOrNull()
    if (next != null && card.nextLabel != null) return Hero(card.nextLabel, next.title, place(next.startLabel, next.room))
    return Hero("Today", if (card.classes.isEmpty()) "No classes today" else "Done for today", null)
}

@Composable
private fun HeroSection(h: Hero, background: Int, modifier: GlanceModifier, refresh: Boolean, chip: String?) {
    Column(modifier = modifier.background(ImageProvider(background)).padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Chip(h.label, R.drawable.widget_chip_glass, White, 12, FontWeight.Normal)
            Spacer(GlanceModifier.defaultWeight())
            if (refresh) RefreshButton() else Spacer(GlanceModifier.height(32.dp))
        }
        Spacer(GlanceModifier.height(8.dp))
        Text(h.title, style = style(White, 18, FontWeight.Medium), maxLines = 1)
        if (h.meta != null) Text(h.meta, style = style(WhiteSoft, 13), maxLines = 1, modifier = GlanceModifier.padding(top = 2.dp))
        if (chip != null) {
            Spacer(GlanceModifier.height(8.dp))
            Chip(chip, R.drawable.widget_chip_glass, White, 11, FontWeight.Medium)
        }
    }
}

@Composable
private fun RefreshButton() {
    Box(
        modifier = GlanceModifier.size(32.dp).background(ImageProvider(R.drawable.widget_button_glass)).clickable(actionRunCallback<RefreshAction>()),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            provider = ImageProvider(R.drawable.ic_refresh),
            contentDescription = "Refresh",
            colorFilter = ColorFilter.tint(White),
            modifier = GlanceModifier.size(15.dp),
        )
    }
}

@Composable
private fun Chip(text: String, background: Int, color: ColorProvider, size: Int, weight: FontWeight) {
    Box(modifier = GlanceModifier.background(ImageProvider(background)).padding(horizontal = 10.dp, vertical = 4.dp)) {
        Text(text, style = style(color, size, weight), maxLines = 1)
    }
}

/* ---------- The white section: today's attendance ---------- */

/** "1 present · 1 absent · 1 not marked", leaving out the zeros; null with no classes today. */
private fun summaryOf(classes: List<CardClass>): String? {
    if (classes.isEmpty()) return null
    val present = classes.count { it.mark == "present" || it.mark == "mixed" }
    val absent = classes.count { it.mark == "absent" }
    val unmarked = classes.size - present - absent
    return listOfNotNull(
        present.takeIf { it > 0 }?.let { "$it present" },
        absent.takeIf { it > 0 }?.let { "$it absent" },
        unmarked.takeIf { it > 0 }?.let { "$it not marked" },
    ).joinToString(" · ")
}

@Composable
private fun Attendance(classes: List<CardClass>, checked: String?, rows: Int) {
    Column(modifier = GlanceModifier.fillMaxSize().background(ImageProvider(R.drawable.widget_sheet)).padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Today's attendance", style = style(Muted, 12, FontWeight.Medium), maxLines = 1, modifier = GlanceModifier.defaultWeight())
            if (checked != null) Text(checked, style = style(Muted, 12), maxLines = 1)
        }
        Spacer(GlanceModifier.height(6.dp))
        if (classes.isEmpty()) {
            Text("No classes today", style = style(Muted, 13), maxLines = 1)
            return@Column
        }
        // The server sends today's classes in time order.
        classes.take(rows).forEach { c ->
            Row(modifier = GlanceModifier.fillMaxWidth().height(ROW_H.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(c.title, style = style(Ink, 14), maxLines = 1, modifier = GlanceModifier.defaultWeight())
                Spacer(GlanceModifier.width(8.dp))
                Status(c.mark)
            }
        }
        val more = classes.size - rows
        if (more > 0) Text("+$more more", style = style(Muted, 12), maxLines = 1, modifier = GlanceModifier.padding(top = 2.dp))
    }
}

/** The chip says the status in words, so it reads the same without colour. */
@Composable
private fun Status(mark: String) {
    when (mark) {
        "present" -> Chip("Present", R.drawable.widget_chip_present, GoodText, 11, FontWeight.Medium)
        "mixed" -> Chip("Partly present", R.drawable.widget_chip_present, GoodText, 11, FontWeight.Medium)
        "absent" -> Chip("Absent", R.drawable.widget_chip_absent, BadText, 11, FontWeight.Medium)
        else -> Chip("Not marked yet", R.drawable.widget_chip_unmarked, Muted, 11, FontWeight.Medium)
    }
}
