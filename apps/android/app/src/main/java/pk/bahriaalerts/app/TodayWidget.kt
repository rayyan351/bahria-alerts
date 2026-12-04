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
import androidx.glance.LocalContext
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
 * One card, no scrolling, styled the way the student chose (Customize widget, [WidgetStyle]):
 * - Full: the class on now (else the next one) above "Today's attendance", each class and its mark.
 * - Next class: just that class, large, with a one-line summary of today's marks.
 * - Attendance: just today's classes and their marks, under a thin band.
 * The background (gradient or photo, the sheet, the corners) is one bitmap from [WidgetArt], so the
 * corners are rounded on Android 8 to 11 too, where cornerRadius() does nothing.
 */
private fun color(c: Long) = ColorProvider(Color(c))

private val White = color(0xFFFFFFFF)
private val WhiteSoft = color(0xDBFFFFFF) // 86%
private val Ink = color(0xFF111114)
private val InkSoft = color(0xB3111114) // 70%
private val Muted = color(0xFF55555F)
private val MutedOnDark = color(0xFFB4B4BE)
private val GoodText = color(0xFF16723F)
private val BadText = color(0xFFB42A0E)

/* Class days are Karachi days, whatever the phone's own time zone. */
private val KARACHI: ZoneId = ZoneId.of("Asia/Karachi")
private fun karachiDay(ms: Long) = Instant.ofEpochMilli(ms).atZone(KARACHI).toLocalDate()

/** A refresh that hasn't finished in this long has died; stop saying "Updating". */
private const val REFRESH_TIMEOUT_MS = 90_000L

/** Text colours and sizes for a style. `k`: how much heights grow (larger text, the phone's font size). */
private class Look(val style: WidgetStyle, val k: Float) {
    val scale = if (style.largeText) WidgetGeometry.LARGE else 1f
    val hero = if (style.darkHeroText) Ink else White
    val heroSoft = if (style.darkHeroText) InkSoft else WhiteSoft
    val onSheet = if (style.sheet == Sheet.DARK) White else Ink
    val sheetMuted = if (style.sheet == Sheet.DARK) MutedOnDark else Muted
    /** See-through chips and buttons on the backdrop: light on dark backdrops, dark on light ones. */
    val glassChip = if (style.darkHeroText) R.drawable.widget_chip_glass_dark else R.drawable.widget_chip_glass
    val glassButton = if (style.darkHeroText) R.drawable.widget_button_glass_dark else R.drawable.widget_button_glass
    val rowH = WidgetGeometry.ROW_H * k
    fun text(color: ColorProvider, size: Int, weight: FontWeight = FontWeight.Normal) =
        TextStyle(color = color, fontSize = (size * scale).sp, fontWeight = weight)
}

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

@Composable
private fun Content(s: Snapshot) {
    val context = LocalContext.current
    val now = System.currentTimeMillis()
    val size = LocalSize.current
    val style = s.style
    val fontScale = context.resources.configuration.fontScale
    val look = remember(style, fontScale) { Look(style, WidgetGeometry.textScale(style, fontScale)) }
    val card = remember(s.card) { s.card?.let(::parseCard) }
    // A card from an earlier day is not today's: never show yesterday's classes as today.
    val fresh = card != null && karachiDay(s.fetchedAt) == karachiDay(now)
    val refreshing = s.refreshingSince > 0 && now - s.refreshingSince < REFRESH_TIMEOUT_MS
    val open = if (s.connected) actionStartActivity(openUrl(appUrl(card))) else actionStartActivity<MainActivity>()
    val day = card?.takeIf { s.connected && fresh && it.hasTimetable }

    val plan = WidgetGeometry.plan(style, size.height.value, day?.classes?.size, fontScale)
    val background = remember(style, size.width.value, size.height.value, plan.heroDp) {
        WidgetArt.background(context, style, size.width.value, size.height.value, plan.heroDp)
    }
    val root = GlanceModifier.fillMaxSize().cornerRadius(style.corners.dp.dp).background(ImageProvider(background)).clickable(open)

    if (day == null) {
        val hero = when {
            !s.connected -> Hero("Bahria Alerts", if (s.revoked) "This widget was disconnected" else "Not connected yet", "Tap to open the app and connect it.")
            !fresh && (refreshing || s.error == null) -> Hero("Today", "Loading your day…", if (refreshing) null else "Tap the arrow if it takes long.")
            !fresh -> Hero("Today", "Couldn't load today's classes", "Check your internet, then tap the arrow.")
            else -> Hero("Today", "Your timetable is on its way", "It appears after your next check.")
        }
        Column(modifier = root) {
            HeroSection(look, hero, GlanceModifier.fillMaxSize(), refresh = s.connected, chip = null, big = false)
        }
        return
    }

    val hero = heroFor(day, now, style.showRoom)
    val checked = when {
        !style.showChecked -> null
        refreshing -> "Updating…"
        s.error != null -> "Couldn't update"
        day.checkedLabel != null -> "Checked ${day.checkedLabel}"
        else -> null
    }
    val summary = summaryOf(day.classes)?.let { "Today: $it" }

    Column(modifier = root) {
        when (plan.mode) {
            WidgetGeometry.Mode.NEXT ->
                HeroSection(look, hero, GlanceModifier.fillMaxSize(), refresh = true, chip = summary, big = plan.big, note = checked)
            WidgetGeometry.Mode.LIST -> {
                Band(look, checked)
                Rows(look, day.classes, plan.rows, header = null)
            }
            WidgetGeometry.Mode.FULL_COMPACT -> {
                CompactHero(look, hero, plan.heroDp)
                Rows(look, day.classes, plan.rows, header = null)
            }
            else -> {
                HeroSection(look, hero, GlanceModifier.fillMaxWidth().height(plan.heroDp.dp), refresh = true, chip = null, big = false)
                Rows(look, day.classes, plan.rows, header = checked ?: "")
            }
        }
    }
}

/* ---------- The backdrop part ---------- */

private data class Hero(val label: String, val title: String, val meta: String?)

private fun place(time: String, room: String?, showRoom: Boolean) = time + (room?.takeIf { showRoom }?.let { " · $it" } ?: "")

/** The class on now, else the next one today, else the first one on the next class day. */
private fun heroFor(card: Card, now: Long, showRoom: Boolean): Hero {
    card.classes.firstOrNull { now >= it.start && now < it.end }?.let { return Hero("Now", it.title, place(it.startLabel, it.room, showRoom)) }
    card.classes.firstOrNull { it.start > now }?.let { return Hero("Next", it.title, place(it.startLabel, it.room, showRoom)) }
    val next = card.next.firstOrNull()
    if (next != null && card.nextLabel != null) return Hero(card.nextLabel, next.title, place(next.startLabel, next.room, showRoom))
    return Hero("Today", if (card.classes.isEmpty()) "No classes today" else "Done for today", null)
}

@Composable
private fun HeroSection(look: Look, h: Hero, modifier: GlanceModifier, refresh: Boolean, chip: String?, big: Boolean, note: String? = null) {
    Column(modifier = modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Chip(look, h.label, look.glassChip, look.hero, 12, FontWeight.Normal)
            Spacer(GlanceModifier.defaultWeight())
            if (refresh && look.style.showRefresh) RefreshButton(look) else Spacer(GlanceModifier.height(32.dp))
        }
        Spacer(GlanceModifier.height(if (big) 14.dp else 8.dp))
        Text(h.title, style = look.text(look.hero, if (big) 24 else 18, FontWeight.Medium), maxLines = if (big) 2 else 1)
        if (h.meta != null) Text(h.meta, style = look.text(look.heroSoft, if (big) 15 else 13), maxLines = 1, modifier = GlanceModifier.padding(top = if (big) 4.dp else 2.dp))
        // Next class on a tall widget: today's summary sits at the bottom edge, not in the middle.
        if (big) Spacer(GlanceModifier.defaultWeight())
        if (chip != null) {
            Spacer(GlanceModifier.height(8.dp))
            Chip(look, chip, look.glassChip, look.hero, 11, FontWeight.Medium)
        }
        if (note != null) Text(note, style = look.text(look.heroSoft, 11), maxLines = 1, modifier = GlanceModifier.padding(top = 6.dp))
    }
}

/** Full on a short widget: "Next · 11:30 am · E-307" over the class, beside the refresh button. */
@Composable
private fun CompactHero(look: Look, h: Hero, heightDp: Float) {
    Row(
        modifier = GlanceModifier.fillMaxWidth().height(heightDp.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(listOfNotNull(h.label, h.meta).joinToString(" · "), style = look.text(look.heroSoft, 12, FontWeight.Medium), maxLines = 1)
            Text(h.title, style = look.text(look.hero, 16, FontWeight.Medium), maxLines = 1)
        }
        if (look.style.showRefresh) RefreshButton(look)
    }
}

/** The thin band on top of the Attendance layout. */
@Composable
private fun Band(look: Look, checked: String?) {
    Row(
        modifier = GlanceModifier.fillMaxWidth().height((WidgetGeometry.BAND_H * look.k).dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text("Today's attendance", style = look.text(look.hero, 14, FontWeight.Medium), maxLines = 1)
            if (checked != null) Text(checked, style = look.text(look.heroSoft, 11), maxLines = 1)
        }
        if (look.style.showRefresh) RefreshButton(look)
    }
}

@Composable
private fun RefreshButton(look: Look) {
    Box(
        modifier = GlanceModifier.size(32.dp).background(ImageProvider(look.glassButton)).clickable(actionRunCallback<RefreshAction>()),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            provider = ImageProvider(R.drawable.ic_refresh),
            contentDescription = "Refresh",
            colorFilter = ColorFilter.tint(look.hero),
            modifier = GlanceModifier.size(15.dp),
        )
    }
}

@Composable
private fun Chip(look: Look, text: String, background: Int, color: ColorProvider, size: Int, weight: FontWeight) {
    Box(modifier = GlanceModifier.background(ImageProvider(background)).padding(horizontal = 10.dp, vertical = 4.dp)) {
        Text(text, style = look.text(color, size, weight), maxLines = 1)
    }
}

/* ---------- The sheet: today's attendance ---------- */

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

/** Today's classes and their marks. `header`: the "Today's attendance" line with this on its right; null for none. */
@Composable
private fun Rows(look: Look, classes: List<CardClass>, rows: Int, header: String?) {
    Column(modifier = GlanceModifier.fillMaxSize().padding(horizontal = 16.dp, vertical = WidgetGeometry.SHEET_PAD.dp)) {
        if (header != null) {
            Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Today's attendance", style = look.text(look.sheetMuted, 12, FontWeight.Medium), maxLines = 1, modifier = GlanceModifier.defaultWeight())
                if (header.isNotEmpty()) Text(header, style = look.text(look.sheetMuted, 12), maxLines = 1)
            }
            Spacer(GlanceModifier.height(6.dp))
        }
        if (classes.isEmpty()) {
            Text("No classes today", style = look.text(look.sheetMuted, 13), maxLines = 1)
            return@Column
        }
        // The server sends today's classes in time order.
        classes.take(rows).forEach { c ->
            Row(modifier = GlanceModifier.fillMaxWidth().height(look.rowH.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(c.title, style = look.text(look.onSheet, 14), maxLines = 1, modifier = GlanceModifier.defaultWeight())
                Spacer(GlanceModifier.width(8.dp))
                Status(look, c.mark)
            }
        }
        val more = classes.size - rows
        if (more > 0) Text("+$more more", style = look.text(look.sheetMuted, 12), maxLines = 1, modifier = GlanceModifier.padding(top = 2.dp))
    }
}

/** The chip says the status in words, so it reads the same without colour. */
@Composable
private fun Status(look: Look, mark: String) {
    when (mark) {
        "present" -> Chip(look, "Present", R.drawable.widget_chip_present, GoodText, 11, FontWeight.Medium)
        "mixed" -> Chip(look, "Partly present", R.drawable.widget_chip_present, GoodText, 11, FontWeight.Medium)
        "absent" -> Chip(look, "Absent", R.drawable.widget_chip_absent, BadText, 11, FontWeight.Medium)
        else -> Chip(look, "Not marked yet", R.drawable.widget_chip_unmarked, Muted, 11, FontWeight.Medium)
    }
}
