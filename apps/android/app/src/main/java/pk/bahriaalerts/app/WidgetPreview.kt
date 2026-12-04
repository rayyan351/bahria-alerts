package pk.bahriaalerts.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import android.util.AttributeSet
import android.view.View

/**
 * The widget as it will look with the chosen style, drawn with sample classes. It follows the same
 * [WidgetGeometry] plan as [TodayWidget] at this view's size, draws the same [WidgetArt]
 * background, and uses the widget's own font, sizes and icon, so what you see is what you get.
 */
class WidgetPreview(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    var style: WidgetStyle = WidgetStyle()
        set(value) {
            if (field == value) return
            field = value
            invalidate()
        }

    private var art: Bitmap? = null
    private var artKey = ""
    private val density = resources.displayMetrics.density
    private val fontScale = resources.configuration.fontScale
    // Widgets draw with the phone's own sans-serif, not the app's font.
    private val regular = Typeface.create("sans-serif", Typeface.NORMAL)
    private val medium = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    /** Only for the background bitmap: shapes change [paint]'s colour and alpha, which drawBitmap would apply. */
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val text = TextPaint(Paint.ANTI_ALIAS_FLAG)
    private val refreshIcon = context.getDrawable(R.drawable.ic_refresh)?.mutate()

    private data class Sample(val title: String, val mark: String)

    private val samples = listOf(
        Sample("Data Structures & Algorithms", "present"),
        Sample("COAL Lab", "absent"),
        Sample("Technical Writing", "unmarked"),
        Sample("Linear Algebra", "unmarked"),
    )

    private fun dp(v: Float) = v * density

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        art?.recycle()
        art = null
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (width == 0 || height == 0) return
        val s = style
        val wDp = width / density
        val hDp = height / density
        val plan = WidgetGeometry.plan(s, hDp, samples.size, fontScale)
        val k = WidgetGeometry.textScale(s, fontScale)
        val scale = if (s.largeText) WidgetGeometry.LARGE else 1f

        val key = "$width×$height×${plan.heroDp}×${s.hashCode()}"
        if (art == null || key != artKey) {
            art?.recycle()
            art = WidgetArt.background(context, s, wDp, hDp, plan.heroDp, pending = true)
            artKey = key
        }
        canvas.drawBitmap(art!!, null, Rect(0, 0, width, height), bitmapPaint)

        val hero = if (s.darkHeroText) 0xFF111114.toInt() else Color.WHITE
        val heroSoft = if (s.darkHeroText) 0xB3111114.toInt() else 0xDBFFFFFF.toInt()
        val onSheet = if (s.sheet == Sheet.DARK) Color.WHITE else 0xFF111114.toInt()
        val sheetMuted = if (s.sheet == Sheet.DARK) 0xFFB4B4BE.toInt() else 0xFF55555F.toInt()
        val glass = if (s.darkHeroText) 0x1F111114 else 0x2EFFFFFF
        val pad = dp(16f)
        val right = width - pad
        val sp = { v: Float -> v * scale * density * fontScale }

        /** One line of text with its top at `top`; returns its height. */
        fun line(str: String, x: Float, top: Float, size: Float, color: Int, bold: Boolean = false, maxWidth: Float = right - x, alignRight: Boolean = false): Float {
            text.typeface = if (bold) medium else regular
            text.textSize = sp(size)
            text.color = color
            val shown = TextUtils.ellipsize(str, text, maxWidth, TextUtils.TruncateAt.END).toString()
            val fm = text.fontMetrics
            val left = if (alignRight) x - text.measureText(shown) else x
            canvas.drawText(shown, left, top - fm.ascent, text)
            return fm.descent - fm.ascent
        }

        fun chipSize(str: String, size: Float): Pair<Float, Float> {
            text.typeface = medium
            text.textSize = sp(size)
            val fm = text.fontMetrics
            return (text.measureText(str) + dp(20f)) to (fm.descent - fm.ascent + dp(8f))
        }

        /** A chip like the widget's (10 dp by 4 dp padding, 12 dp corners); returns its height. */
        fun chip(str: String, x: Float, top: Float, size: Float, fill: Int, color: Int, alignRight: Boolean = false): Float {
            val (w, h) = chipSize(str, size)
            val left = if (alignRight) x - w else x
            paint.color = fill
            canvas.drawRoundRect(RectF(left, top, left + w, top + h), dp(12f), dp(12f), paint)
            line(str, left + dp(10f), top + dp(4f), size, color, bold = true, maxWidth = w)
            return h
        }

        fun refresh(cx: Float, cy: Float) {
            if (!s.showRefresh) return
            paint.color = glass
            canvas.drawCircle(cx, cy, dp(16f), paint)
            refreshIcon?.let {
                val r = dp(7.5f).toInt()
                it.setBounds(cx.toInt() - r, cy.toInt() - r, cx.toInt() + r, cy.toInt() + r)
                it.setTint(hero)
                it.draw(canvas)
            }
        }

        fun rows(top: Float, count: Int) {
            var y = top
            val rowH = dp(WidgetGeometry.ROW_H * k)
            for (c in samples.take(count)) {
                val (label, fill, color) = when (c.mark) {
                    "present" -> Triple("Present", 0xFFE3F6EA.toInt(), 0xFF16723F.toInt())
                    "absent" -> Triple("Absent", 0xFFFFEBE6.toInt(), 0xFFB42A0E.toInt())
                    else -> Triple("Not marked yet", 0xFFF1F1EE.toInt(), 0xFF55555F.toInt())
                }
                val (chipW, chipH) = chipSize(label, 11f)
                text.textSize = sp(14f)
                val titleH = text.fontMetrics.let { it.descent - it.ascent }
                line(c.title, pad, y + (rowH - titleH) / 2, 14f, onSheet, maxWidth = right - pad - chipW - dp(8f))
                chip(label, right, y + (rowH - chipH) / 2, 11f, fill, color, alignRight = true)
                y += rowH
            }
            val more = samples.size - count
            if (more > 0) line("+$more more", pad, y + dp(2f), 12f, sheetMuted)
        }

        val checked = if (s.showChecked) "Checked 10:42 pm" else null
        val room = if (s.showRoom) "11:30 am · E-307" else "11:30 am"
        val sheetTop = dp(plan.heroDp)
        when (plan.mode) {
            WidgetGeometry.Mode.FULL, WidgetGeometry.Mode.MESSAGE -> {
                var y = dp(14f)
                chip("Next", pad, y + dp(4f), 12f, glass, hero)
                refresh(right - dp(16f), y + dp(16f))
                y += dp(32f + 8f)
                y += line("Linear Algebra", pad, y, 18f, hero, bold = true)
                line(room, pad, y + dp(2f), 13f, heroSoft)
                var top = sheetTop + dp(WidgetGeometry.SHEET_PAD)
                line("Today's attendance", pad, top, 12f, sheetMuted, bold = true, maxWidth = right - pad - dp(120f))
                if (checked != null) line(checked, right, top, 12f, sheetMuted, alignRight = true)
                top += dp(WidgetGeometry.HEADER_H * k)
                rows(top, plan.rows)
            }
            WidgetGeometry.Mode.FULL_COMPACT -> {
                val mid = sheetTop / 2
                text.textSize = sp(12f)
                val h1 = text.fontMetrics.let { it.descent - it.ascent }
                text.textSize = sp(16f)
                val h2 = text.fontMetrics.let { it.descent - it.ascent }
                val top = mid - (h1 + h2) / 2
                line("Next · $room", pad, top, 12f, heroSoft, bold = true, maxWidth = right - pad - dp(44f))
                line("Linear Algebra", pad, top + h1, 16f, hero, bold = true, maxWidth = right - pad - dp(44f))
                refresh(right - dp(16f), mid)
                rows(sheetTop + dp(WidgetGeometry.SHEET_PAD), plan.rows)
            }
            WidgetGeometry.Mode.NEXT -> {
                var y = dp(14f)
                chip("Next", pad, y + dp(4f), 12f, glass, hero)
                refresh(right - dp(16f), y + dp(16f))
                y += dp(32f) + dp(if (plan.big) 14f else 8f)
                y += line("Linear Algebra", pad, y, if (plan.big) 24f else 18f, hero, bold = true)
                y += dp(if (plan.big) 4f else 2f) + line(room, pad, y + dp(if (plan.big) 4f else 2f), if (plan.big) 15f else 13f, heroSoft)
                val summary = "Today: 1 present · 1 absent · 2 not marked"
                text.textSize = sp(11f)
                val noteH = if (checked != null) dp(6f) + text.fontMetrics.let { it.descent - it.ascent } else 0f
                val chipH = chipSize(summary, 11f).second
                // As on the widget: on a tall card the summary sits at the bottom edge.
                val chipTop = if (plan.big) maxOf(y + dp(8f), height - dp(14f) - noteH - chipH) else y + dp(8f)
                chip(summary, pad, chipTop, 11f, glass, hero)
                if (checked != null) line(checked, pad, chipTop + chipH + dp(6f), 11f, heroSoft)
            }
            WidgetGeometry.Mode.LIST -> {
                text.textSize = sp(14f)
                val h1 = text.fontMetrics.let { it.descent - it.ascent }
                text.textSize = sp(11f)
                val h2 = if (checked != null) text.fontMetrics.let { it.descent - it.ascent } else 0f
                val top = (sheetTop - h1 - h2) / 2
                line("Today's attendance", pad, top, 14f, hero, bold = true, maxWidth = right - pad - dp(44f))
                if (checked != null) line(checked, pad, top + h1, 11f, heroSoft)
                refresh(right - dp(16f), sheetTop / 2)
                rows(sheetTop + dp(WidgetGeometry.SHEET_PAD), plan.rows)
            }
        }
    }
}
