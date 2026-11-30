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
import androidx.glance.action.Action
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
import androidx.glance.appwidget.lazy.itemsIndexed
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.color.ColorProvider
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
import androidx.glance.unit.ColorProvider as GlanceColor
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * The web app's light, phone-first design (apps/web/DESIGN.md, tokens in apps/web/src/app/globals.css):
 * white cards on a warm off-white page, the violet "Next class" hero, a black circle button, a lemon
 * chip for hours left, and colour only where it means something. The night colours are our own
 * dark version, for phones in dark mode. Rounded surfaces are drawables (res/drawable*), so they stay
 * rounded on Android 8 to 11, where cornerRadius() does nothing.
 */
private fun tone(day: Long, night: Long) = ColorProvider(day = Color(day), night = Color(night))
private fun fixed(c: Long) = GlanceColor(Color(c))

private val Text1 = tone(0xFF111114, 0xFFF2F2F0)
private val Text2 = tone(0xFF55555F, 0xFFA6A6B0)
private val Hairline = tone(0x14111114, 0x17FFFFFF)
private val Tile = tone(0xFFF1F1EE, 0xFF2A2A31)
private val Brand = tone(0xFF4B4BE0, 0xFFA5A5FF)
private val BrandSoft = tone(0x1A5B5BF6, 0x405B5BF6)
private val Good = tone(0xFF16723F, 0xFF6BD69B)
private val GoodSoft = tone(0xFFE3F6EA, 0xFF183626)
private val Warn = tone(0xFF8A4B00, 0xFFF5B95A)
private val WarnSoft = tone(0xFFFFF4E0, 0xFF3A2C12)
private val Bad = tone(0xFFB42A0E, 0xFFFF8C72)
private val BadSoft = tone(0xFFFFEBE6, 0xFF421B14)

/* Bars: the same in light and dark, like the web app's --*-bar. */
private val BarBrand = fixed(0xFF5B5BF6)
private val BarWarn = fixed(0xFFF5A524)
private val BarBad = fixed(0xFFFF6A4A)

/* On the violet hero. */
private val White = fixed(0xFFFFFFFF)
private val WhiteSoft = fixed(0xDBFFFFFF)
private val Glass = fixed(0x2EFFFFFF)
private val Lemon = fixed(0xFFEEF27A)
private val LemonText = fixed(0xFF26260A)
private val HeroGood = fixed(0xFFE3F6EA)
private val HeroGoodText = fixed(0xFF16723F)
private val HeroBad = fixed(0xFFFFEBE6)
private val HeroBadText = fixed(0xFFB42A0E)

/* Class days are Karachi days, whatever the phone's own time zone. */
private val KARACHI: ZoneId = ZoneId.of("Asia/Karachi")
private val DAY_LONG: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.ENGLISH)
private val DAY_SHORT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)
private fun karachiDay(ms: Long) = Instant.ofEpochMilli(ms).atZone(KARACHI).toLocalDate()

/** A refresh that hasn't finished in this long has died; stop saying "Updating". */
private const val REFRESH_TIMEOUT_MS = 90_000L

private fun style(color: GlanceColor, size: Int, weight: FontWeight = FontWeight.Normal) =
    TextStyle(color = color, fontSize = size.sp, fontWeight = weight)

/**
 * How much room the launcher gives us. Small: the hero alone. Medium: the hero and the day.
 * Large: a "Today" header above them, like the web app's Today screen.
 */
private enum class Fit { Small, Medium, Large }

private fun fitFor(height: Dp) = when {
    height < 150.dp -> Fit.Small
    height < 270.dp -> Fit.Medium
    else -> Fit.Large
}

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
    val fit = fitFor(LocalSize.current.height)
    val card = remember(s.card) { s.card?.let(::parseCard) }
    // A card from an earlier day is not today's: never show yesterday's classes as today.
    val fresh = card != null && karachiDay(s.fetchedAt) == karachiDay(now)
    val refreshing = s.refreshingSince > 0 && now - s.refreshingSince < REFRESH_TIMEOUT_MS
    val open = if (s.connected) actionStartActivity(openUrl(appUrl(card))) else actionStartActivity<MainActivity>()

    val day = card?.takeIf { s.connected && fresh && it.hasTimetable }
    if (day == null) {
        Notice(
            fit = fit,
            now = now,
            open = open,
            showRefresh = s.connected,
            title = when {
                !s.connected -> if (s.revoked) "This widget was disconnected" else "Not connected yet"
                !fresh && (refreshing || s.error == null) -> "Loading your day…"
                !fresh -> "Couldn't load today's classes"
                else -> "Your timetable is on its way"
            },
            hint = when {
                !s.connected -> "Tap here to open Bahria Alerts and connect it."
                !fresh && refreshing -> null
                !fresh && s.error == null -> "Tap the arrow if it takes long."
                !fresh -> "Check your internet, then tap the arrow."
                else -> "It appears after your next check."
            },
        )
        return
    }

    val footer = when {
        refreshing -> "Updating…"
        s.error != null -> "Couldn't update. Tap the arrow to try again."
        day.checkedLabel != null -> "Checked ${day.checkedLabel}"
        else -> null
    }
    val hero = heroFor(day, now)
    val remaining = day.classes.count { it.end > now }
    val showNext = remaining == 0 && day.nextLabel != null && day.next.isNotEmpty()
    val hasList = day.classes.isNotEmpty() || showNext

    if (fit == Fit.Small) {
        Hero(hero, GlanceModifier.fillMaxSize().clickable(open), refresh = true, roomy = false)
        return
    }

    Column(modifier = GlanceModifier.fillMaxSize().background(ImageProvider(R.drawable.widget_page)).padding(10.dp).clickable(open)) {
        if (fit == Fit.Large) Header(now)
        Hero(
            hero,
            if (hasList) GlanceModifier.fillMaxWidth() else GlanceModifier.fillMaxWidth().defaultWeight(),
            refresh = fit == Fit.Medium,
            roomy = fit == Fit.Large,
        )
        if (hasList) {
            Spacer(GlanceModifier.height(8.dp))
            Box(modifier = GlanceModifier.fillMaxWidth().defaultWeight().background(ImageProvider(R.drawable.widget_card)).padding(horizontal = 12.dp, vertical = 2.dp)) {
                Schedule(day, now, showNext)
            }
        }
        val foot = listOfNotNull(if (fit == Fit.Medium) DAY_SHORT.format(Instant.ofEpochMilli(now).atZone(KARACHI)) else null, footer).joinToString(" · ")
        if (foot.isNotEmpty()) {
            Text(foot, style = style(Text2, 11), maxLines = 1, modifier = GlanceModifier.padding(start = 6.dp, top = 6.dp, end = 6.dp))
        }
    }
}

/* ---------- The header (large widgets): the date, "Today", and the refresh circle ---------- */

@Composable
private fun Header(now: Long) {
    Row(modifier = GlanceModifier.fillMaxWidth().padding(start = 6.dp, top = 2.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(DAY_LONG.format(Instant.ofEpochMilli(now).atZone(KARACHI)), style = style(Text2, 12), maxLines = 1)
            Text("Today", style = style(Text1, 24, FontWeight.Bold), maxLines = 1)
        }
        RefreshButton(R.drawable.widget_button, 40.dp)
    }
}

@Composable
private fun RefreshButton(background: Int, size: Dp) {
    Box(
        modifier = GlanceModifier.size(size).background(ImageProvider(background)).clickable(actionRunCallback<RefreshAction>()),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            provider = ImageProvider(R.drawable.ic_refresh),
            contentDescription = "Refresh",
            colorFilter = ColorFilter.tint(White),
            modifier = GlanceModifier.size(size * 0.45f),
        )
    }
}

/* ---------- The hero: the class on now, else the next one ---------- */

private enum class ChipTone { Lemon, Good, Bad, Glass }

private data class HeroModel(val label: String, val title: String, val meta: String?, val chip: String?, val chipTone: ChipTone)

/** The class on now, else the next one today, else the first one on the next class day, else a summary of today. */
private fun heroFor(card: Card, now: Long): HeroModel {
    val current = card.classes.firstOrNull { now >= it.start && now < it.end }
    val upcoming = card.classes.firstOrNull { it.start > now }
    val c = current ?: upcoming
    if (c != null) {
        val (chip, chipTone) = when {
            c.mark == "present" -> "Present ✓" to ChipTone.Good
            c.mark == "absent" -> "Absent ✗" to ChipTone.Bad
            c.allowanceState == "over" -> c.allowance to ChipTone.Bad
            else -> c.allowance to ChipTone.Lemon
        }
        return HeroModel(
            label = if (current != null) "On now" else "Next class",
            title = c.title,
            meta = "${c.startLabel} – ${c.endLabel}" + (c.room?.let { " · $it" } ?: ""),
            chip = chip,
            chipTone = chipTone,
        )
    }
    val summary = summaryOf(card.classes)
    val next = card.next.firstOrNull()
    if (next != null && card.nextLabel != null) {
        return HeroModel(
            label = card.nextLabel,
            title = next.title,
            meta = next.startLabel + (next.room?.let { " · $it" } ?: ""),
            chip = summary?.let { "Today: $it" },
            chipTone = ChipTone.Glass,
        )
    }
    return if (card.classes.isEmpty()) {
        HeroModel("Today", "No classes today", null, null, ChipTone.Glass)
    } else {
        HeroModel("Today", "Done for today", summary, null, ChipTone.Glass)
    }
}

/** "3 present · 1 not marked". */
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
private fun Hero(h: HeroModel, modifier: GlanceModifier, refresh: Boolean, roomy: Boolean) {
    Column(modifier = modifier.background(ImageProvider(R.drawable.widget_hero)).padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Pill(h.label, Glass, White)
            Spacer(GlanceModifier.defaultWeight())
            if (refresh) RefreshButton(R.drawable.widget_button_glass, 30.dp)
        }
        Spacer(GlanceModifier.height(if (roomy) 10.dp else 6.dp))
        Text(h.title, style = style(White, if (roomy) 20 else 17, FontWeight.Bold), maxLines = if (roomy) 2 else 1)
        if (h.meta != null) {
            Text(h.meta, style = style(WhiteSoft, 13), maxLines = 1, modifier = GlanceModifier.padding(top = 2.dp))
        }
        if (h.chip != null) {
            Spacer(GlanceModifier.height(if (roomy) 12.dp else 8.dp))
            val (bg, fg) = when (h.chipTone) {
                ChipTone.Lemon -> Lemon to LemonText
                ChipTone.Good -> HeroGood to HeroGoodText
                ChipTone.Bad -> HeroBad to HeroBadText
                ChipTone.Glass -> Glass to White
            }
            Pill(h.chip, bg, fg)
        }
    }
}

@Composable
private fun Pill(text: String, bg: GlanceColor, fg: GlanceColor) {
    Box(modifier = GlanceModifier.background(bg).cornerRadius(12.dp).padding(horizontal = 10.dp, vertical = 4.dp)) {
        Text(text, style = style(fg, 12, FontWeight.Medium), maxLines = 1)
    }
}

/* ---------- The day: one white card of rows, then the next class day once today is over ---------- */

private sealed interface Line
private data class ClassLine(val c: CardClass) : Line
private data class NextHeading(val label: String) : Line
private data class NextLine(val n: NextClass) : Line

@Composable
private fun Schedule(card: Card, now: Long, showNext: Boolean) {
    val lines = buildList<Line> {
        card.classes.forEach { add(ClassLine(it)) }
        if (showNext) {
            add(NextHeading(card.nextLabel!!))
            card.next.forEach { add(NextLine(it)) }
        }
    }
    LazyColumn(modifier = GlanceModifier.fillMaxSize()) {
        itemsIndexed(lines, itemId = { i, _ -> i.toLong() }) { i, line ->
            // A hairline between rows of one list, not above the first or above a heading.
            val divider = i > 0 && line !is NextHeading && lines[i - 1] !is NextHeading
            Column(modifier = GlanceModifier.fillMaxWidth()) {
                if (divider) Box(modifier = GlanceModifier.fillMaxWidth().height(1.dp).background(Hairline)) {}
                when (line) {
                    is ClassLine -> ClassRow(line.c, now)
                    is NextHeading -> Text(line.label, style = style(Text1, 13, FontWeight.Bold), modifier = GlanceModifier.padding(top = 12.dp, bottom = 2.dp))
                    is NextLine -> NextRow(line.n)
                }
            }
        }
    }
}

@Composable
private fun ClassRow(c: CardClass, now: Long) {
    val onNow = now in c.start until c.end
    val done = now >= c.end
    val bar = when (c.allowanceState) {
        "over" -> BarBad
        "edge" -> BarWarn
        else -> BarBrand
    }
    Row(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = GlanceModifier.width(60.dp)) {
            Text(c.startLabel, style = style(if (done) Text2 else Text1, 13, FontWeight.Bold), maxLines = 1)
            Text(c.endLabel, style = style(Text2, 11), maxLines = 1)
        }
        Box(modifier = GlanceModifier.width(3.dp).height(30.dp).background(bar).cornerRadius(2.dp)) {}
        Spacer(GlanceModifier.width(10.dp))
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(c.title, style = style(if (done) Text2 else Text1, 13, FontWeight.Medium), maxLines = 1)
            // Hours left to miss only when they need attention, like the web app's Today screen.
            val warn = c.allowanceState == "over" || c.allowanceState == "edge"
            val sub = listOfNotNull(c.room, c.allowance?.takeIf { warn }).joinToString(" · ")
            if (sub.isNotEmpty()) {
                Text(sub, style = style(if (c.allowanceState == "over") Bad else if (warn) Warn else Text2, 11), maxLines = 1)
            }
        }
        Spacer(GlanceModifier.width(6.dp))
        Status(c, onNow, done)
    }
}

/** One status chip per class. Classes still to come have none: the calm default. */
@Composable
private fun Status(c: CardClass, onNow: Boolean, done: Boolean) {
    when {
        c.mark == "present" -> Pill("Present ✓", GoodSoft, Good)
        c.mark == "absent" -> Pill("Absent ✗", BadSoft, Bad)
        c.mark == "mixed" -> Pill("Part ✓", WarnSoft, Warn)
        onNow -> Pill("On now", BrandSoft, Brand)
        done -> Pill("Not marked", Tile, Text2)
    }
}

@Composable
private fun NextRow(n: NextClass) {
    Row(modifier = GlanceModifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(n.startLabel, style = style(Text1, 13, FontWeight.Bold), maxLines = 1, modifier = GlanceModifier.width(70.dp))
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(n.title, style = style(Text1, 13, FontWeight.Medium), maxLines = 1)
            if (n.room != null) Text(n.room, style = style(Text2, 11), maxLines = 1)
        }
    }
}

/* ---------- Not connected, loading, or no timetable yet ---------- */

@Composable
private fun Notice(fit: Fit, now: Long, open: Action, showRefresh: Boolean, title: String, hint: String?) {
    Column(modifier = GlanceModifier.fillMaxSize().background(ImageProvider(R.drawable.widget_page)).padding(16.dp).clickable(open)) {
        Row(modifier = GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = GlanceModifier.defaultWeight()) {
                if (fit != Fit.Small) Text(DAY_LONG.format(Instant.ofEpochMilli(now).atZone(KARACHI)), style = style(Text2, 12), maxLines = 1)
                Text("Today", style = style(Text1, if (fit == Fit.Small) 18 else 22, FontWeight.Bold), maxLines = 1)
            }
            if (showRefresh) RefreshButton(R.drawable.widget_button, 36.dp)
        }
        Spacer(GlanceModifier.height(if (fit == Fit.Small) 6.dp else 12.dp))
        Text(title, style = style(Text1, 14, FontWeight.Medium), maxLines = 2)
        if (hint != null) Text(hint, style = style(Text2, 12), maxLines = 2, modifier = GlanceModifier.padding(top = 2.dp))
    }
}
