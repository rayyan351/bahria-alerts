package pk.bahriaalerts.app

import android.graphics.Color
import org.json.JSONObject

/*
 * How the student wants their widget to look. One style for all of their Bahria Alerts widgets,
 * kept in app-private storage as JSON. Anything unreadable or out of range falls back to the default,
 * so a bad value can never break the widget.
 */

enum class WidgetLayout(val label: String) {
    /** The class on now or next, above today's attendance. */
    FULL("Full"),
    /** Just the class on now or next, large. */
    NEXT("Next class"),
    /** Just today's classes and their marks. */
    LIST("Attendance"),
}

enum class Backdrop(val label: String, val start: Int, val end: Int) {
    VIOLET("Violet", 0xFF7472FF.toInt(), 0xFF4F4BEA.toInt()),
    OCEAN("Ocean", 0xFF38BDF8.toInt(), 0xFF2563EB.toInt()),
    FOREST("Forest", 0xFF34D399.toInt(), 0xFF047857.toInt()),
    SUNSET("Sunset", 0xFFFB923C.toInt(), 0xFFE11D48.toInt()),
    ROSE("Rose", 0xFFF472B6.toInt(), 0xFF9333EA.toInt()),
    GRAPHITE("Graphite", 0xFF3F3F46.toInt(), 0xFF111114.toInt()),
    /** Two colours the student picked. */
    CUSTOM("Custom", 0xFF7472FF.toInt(), 0xFF4F4BEA.toInt()),
    /** A photo from their phone, darkened so text stays readable. */
    PHOTO("Photo", 0xFF111114.toInt(), 0xFF111114.toInt()),
}

/** The section under the class: today's attendance. */
enum class Sheet(val label: String) {
    LIGHT("Light"),
    DARK("Dark"),
    /** See-through white over the backdrop. */
    GLASS("Glass"),
}

enum class Corners(val label: String, val dp: Float) {
    ROUND("Round", 28f),
    SOFT("Soft", 16f),
    SQUARE("Square", 4f),
}

data class WidgetStyle(
    val layout: WidgetLayout = WidgetLayout.FULL,
    val backdrop: Backdrop = Backdrop.VIOLET,
    val customStart: Int = Backdrop.CUSTOM.start,
    val customEnd: Int = Backdrop.CUSTOM.end,
    /** How much a photo is darkened, in percent. Never below [MIN_DIM], so white text stays readable. */
    val photoDim: Int = 40,
    /** Changes when a new photo is chosen, so the widget draws the new one. 0 = no photo saved. */
    val photoVersion: Long = 0L,
    val sheet: Sheet = Sheet.LIGHT,
    val corners: Corners = Corners.ROUND,
    val largeText: Boolean = false,
    val showRoom: Boolean = true,
    val showRefresh: Boolean = true,
    val showChecked: Boolean = true,
) {
    /** The backdrop's two colours (a photo is drawn over a dark base). */
    val colors: Pair<Int, Int>
        get() = if (backdrop == Backdrop.CUSTOM) customStart to customEnd else backdrop.start to backdrop.end

    /** A photo backdrop that has no photo saved falls back to the default colours. */
    val usesPhoto: Boolean get() = backdrop == Backdrop.PHOTO && photoVersion > 0

    /** Dark text on light custom colours, white text everywhere else. */
    val darkHeroText: Boolean
        get() = !usesPhoto && backdrop == Backdrop.CUSTOM && (luminance(customStart) + luminance(customEnd)) / 2 > LIGHT_BACKDROP

    fun toJson(): String = JSONObject()
        .put("v", 1)
        .put("layout", layout.name)
        .put("backdrop", backdrop.name)
        .put("customStart", customStart)
        .put("customEnd", customEnd)
        .put("photoDim", photoDim)
        .put("photoVersion", photoVersion)
        .put("sheet", sheet.name)
        .put("corners", corners.name)
        .put("largeText", largeText)
        .put("showRoom", showRoom)
        .put("showRefresh", showRefresh)
        .put("showChecked", showChecked)
        .toString()

    companion object {
        const val MIN_DIM = 20
        const val MAX_DIM = 80
        private const val LIGHT_BACKDROP = 0.55

        /** Reads a saved style; anything missing, unknown or out of range becomes its default. */
        fun fromJson(json: String?): WidgetStyle {
            if (json.isNullOrBlank()) return WidgetStyle()
            return try {
                val o = JSONObject(json)
                val d = WidgetStyle()
                WidgetStyle(
                    layout = enumOr(o.optString("layout"), d.layout),
                    backdrop = enumOr(o.optString("backdrop"), d.backdrop),
                    customStart = opaque(o.optInt("customStart", d.customStart)),
                    customEnd = opaque(o.optInt("customEnd", d.customEnd)),
                    photoDim = o.optInt("photoDim", d.photoDim).coerceIn(MIN_DIM, MAX_DIM),
                    photoVersion = o.optLong("photoVersion", 0L).coerceAtLeast(0L),
                    sheet = enumOr(o.optString("sheet"), d.sheet),
                    corners = enumOr(o.optString("corners"), d.corners),
                    largeText = o.optBoolean("largeText", d.largeText),
                    showRoom = o.optBoolean("showRoom", d.showRoom),
                    showRefresh = o.optBoolean("showRefresh", d.showRefresh),
                    showChecked = o.optBoolean("showChecked", d.showChecked),
                )
            } catch (_: Exception) {
                WidgetStyle()
            }
        }

        private inline fun <reified E : Enum<E>> enumOr(name: String, fallback: E): E =
            enumValues<E>().firstOrNull { it.name == name } ?: fallback

        /** Colours are always fully opaque: see-through text backgrounds are what make widgets unreadable. */
        fun opaque(color: Int): Int = color or 0xFF000000.toInt()

        /** "#5B5BF6" or "5b5bf6" → the colour; null for anything else. */
        fun parseHex(text: String): Int? {
            val hex = text.trim().removePrefix("#")
            if (!Regex("^[0-9a-fA-F]{6}$").matches(hex)) return null
            return opaque(hex.toLong(16).toInt())
        }

        fun hex(color: Int): String = String.format("#%06X", color and 0xFFFFFF)

        /** Relative luminance (WCAG), 0 = black, 1 = white. */
        fun luminance(color: Int): Double {
            fun channel(c: Int): Double {
                val s = c / 255.0
                return if (s <= 0.03928) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * channel(Color.red(color)) + 0.7152 * channel(Color.green(color)) + 0.0722 * channel(Color.blue(color))
        }

        /** Colours offered for a custom backdrop. */
        val SWATCHES: List<Int> = listOf(
            0xFF7472FF, 0xFF4F4BEA, 0xFF38BDF8, 0xFF2563EB, 0xFF22D3EE, 0xFF0F766E,
            0xFF34D399, 0xFF047857, 0xFFA3E635, 0xFFFACC15, 0xFFFB923C, 0xFFE11D48,
            0xFFF472B6, 0xFF9333EA, 0xFFF5F5F4, 0xFF71717A, 0xFF3F3F46, 0xFF111114,
        ).map { it.toInt() }
    }
}
