package pk.bahriaalerts.app

import org.json.JSONObject

/** The server's Today card (GET /api/widget/today, apps/web/src/server/widget.ts), already worded in Karachi time. */
data class Card(
    val date: String,
    val hasTimetable: Boolean,
    val classes: List<CardClass>,
    val nextLabel: String?,
    val next: List<NextClass>,
    val checkedLabel: String?,
    val appUrl: String,
)

data class CardClass(
    val start: Long,
    val end: Long,
    val startLabel: String,
    val endLabel: String,
    val title: String,
    val room: String?,
    /** present | absent | mixed | unmarked */
    val mark: String,
    val allowance: String?,
    /** safe | edge | over | null */
    val allowanceState: String?,
)

data class NextClass(val startLabel: String, val title: String, val room: String?)

private fun JSONObject.str(name: String): String? = if (isNull(name)) null else optString(name).takeIf { it.isNotEmpty() }

fun parseCard(json: String): Card? = try {
    val o = JSONObject(json)
    val cls = o.optJSONArray("classes")
    val next = o.optJSONObject("next")
    val nextClasses = next?.optJSONArray("classes")
    Card(
        date = o.optString("date"),
        hasTimetable = o.optBoolean("hasTimetable"),
        classes = (0 until (cls?.length() ?: 0)).map { i ->
            val c = cls!!.getJSONObject(i)
            CardClass(
                start = c.optLong("start"), end = c.optLong("end"),
                startLabel = c.optString("startLabel"), endLabel = c.optString("endLabel"),
                title = c.optString("title"), room = c.str("room"),
                mark = c.optString("mark", "unmarked"),
                allowance = c.str("allowance"), allowanceState = c.str("allowanceState"),
            )
        },
        nextLabel = next?.str("label"),
        next = (0 until (nextClasses?.length() ?: 0)).map { i ->
            val c = nextClasses!!.getJSONObject(i)
            NextClass(c.optString("startLabel"), c.optString("title"), c.str("room"))
        },
        checkedLabel = o.str("checkedLabel"),
        appUrl = o.optString("appUrl", "${BuildConfig.APP_ORIGIN}/today"),
    )
} catch (e: Exception) {
    null
}
