package pk.bahriaalerts.app

/*
 * How a widget of a given size is laid out, for each layout the student can choose. Shared by the
 * widget ([TodayWidget]) and the Customize preview ([WidgetPreview]), so the preview always shows
 * what the widget will. All sizes in dp.
 */
internal object WidgetGeometry {
    /** The backdrop part of Full. */
    const val HERO_H = 112f
    /** The backdrop part of Full on a short widget: label, class and refresh on two lines. */
    const val COMPACT_HERO_H = 64f
    /** The band on top of Attendance. */
    const val BAND_H = 52f
    const val ROW_H = 26f
    const val MORE_H = 18f
    /** Padding above and below the rows. */
    const val SHEET_PAD = 12f
    /** "Today's attendance" and the gap under it. */
    const val HEADER_H = 22f
    const val MAX_ROWS = 6
    const val LARGE = 1.15f
    /** Below this height, Full uses the compact backdrop so it can still show the classes. */
    const val COMPACT_BELOW = 190f
    /** Below this height, Next class uses the smaller title. */
    const val NEXT_BIG_FROM = 150f

    enum class Mode {
        /** Nothing to show yet (not connected, loading, error): a message on the backdrop. */
        MESSAGE,
        FULL,
        FULL_COMPACT,
        NEXT,
        LIST,
    }

    data class Plan(
        val mode: Mode,
        /** How tall the backdrop part is; the sheet fills the rest. */
        val heroDp: Float,
        /** Class rows that fit (the rest become "+N more"). */
        val rows: Int,
        /** Next class: the large title. */
        val big: Boolean,
    )

    /** Text scale for a style: larger text, and the phone's own font size (rows must grow with it). */
    fun textScale(style: WidgetStyle, fontScale: Float) = (if (style.largeText) LARGE else 1f) * maxOf(1f, fontScale)

    fun plan(style: WidgetStyle, heightDp: Float, classes: Int?, fontScale: Float): Plan {
        if (classes == null) return Plan(Mode.MESSAGE, heightDp, 0, false)
        val k = textScale(style, fontScale)
        val rowH = ROW_H * k
        return when (style.layout) {
            WidgetLayout.NEXT -> Plan(Mode.NEXT, heightDp, 0, heightDp >= NEXT_BIG_FROM)
            WidgetLayout.LIST -> {
                val hero = BAND_H * k
                Plan(Mode.LIST, hero, rowsThatFit(heightDp - hero - 2 * SHEET_PAD, rowH, classes), false)
            }
            WidgetLayout.FULL -> if (heightDp < COMPACT_BELOW) {
                val hero = COMPACT_HERO_H * k
                Plan(Mode.FULL_COMPACT, hero, rowsThatFit(heightDp - hero - 2 * SHEET_PAD, rowH, classes), false)
            } else {
                val hero = HERO_H * k
                Plan(Mode.FULL, hero, rowsThatFit(heightDp - hero - 2 * SHEET_PAD - HEADER_H * k, rowH, classes), false)
            }
        }
    }

    /** How many class rows fit in `room`, leaving space for "+N more" when some are left out. */
    fun rowsThatFit(room: Float, rowH: Float, total: Int): Int {
        if (room <= 0f || total == 0) return 0
        val all = minOf(total, MAX_ROWS, (room / rowH).toInt())
        return if (all >= total) all else maxOf(0, minOf(all, ((room - MORE_H) / rowH).toInt()))
    }
}
