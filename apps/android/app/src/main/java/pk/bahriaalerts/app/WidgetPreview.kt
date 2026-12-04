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
 * The widget as it will look with the chosen style, drawn with sample classes. The background is
 * the same [WidgetArt] drawing the widget uses; the text follows [TodayWidget]'s layouts and sizes.
 */
class WidgetPreview(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    var style: WidgetStyle = WidgetStyle()
        set(value) {
            if (field == value) return
            field = value
            art = null
            invalidate()
        }

    private var art: Bitmap? = null
    private var artKey = ""
    private val density = resources.displayMetrics.density
    private val fontScale = resources.configuration.fontScale
    private val font: Typeface = try {
        resources.getFont(R.font.dm_sans)
    } catch (_: Exception) {
        Typeface.DEFAULT
    }
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val text = TextPaint(Paint.ANTI_ALIAS_FLAG)

    private data class Sample(val title: String, val mark: String)

    private val samples = listOf(Sample("Data Structures & Algorithm", "present"), Sample("COAL Lab", "absent"), Sample("Linear Algebra", "unmarked"))

    private fun dp(v: Float) = v * density

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (width == 0 || height == 0) return
        val s = style
        val scale = if (s.largeText) LARGE else 1f
        val wDp = width / density
        val hDp = height / density
        val heroDp = when (s.layout) {
            WidgetLayout.FULL -> HERO_H * scale
            WidgetLayout.NEXT -> hDp
            WidgetLayout.LIST -> BAND_H * scale
        }
        val key = "$width×$height×$heroDp×${s.hashCode()}"
        if (art == null || key != artKey) {
            art?.recycle()
            art = WidgetArt.background(context, s, wDp, hDp, heroDp)
            artKey = key
        }
        canvas.drawBitmap(art!!, null, Rect(0, 0, width, height), paint)

        val hero = if (s.darkHeroText) 0xFF111114.toInt() else Color.WHITE
        val heroSoft = if (s.darkHeroText) 0xB3111114.toInt() else 0xDBFFFFFF.toInt()
        val onSheet = if (s.sheet == Sheet.DARK) Color.WHITE else 0xFF111114.toInt()
        val sheetMuted = if (s.sheet == Sheet.DARK) 0xFFB4B4BE.toInt() else 0xFF55555F.toInt()
        val pad = dp(16f)
        val right = width - pad
        val sp = { v: Float -> v * scale * density * fontScale }

        fun line(str: String, x: Float, baseline: Float, size: Float, color: Int, bold: Boolean = false, maxWidth: Float = right - x): Float {
            text.typeface = Typeface.create(font, if (bold) Typeface.BOLD else Typeface.NORMAL)
            text.textSize = sp(size)
            text.color = color
            val shown = TextUtils.ellipsize(str, text, maxWidth, TextUtils.TruncateAt.END).toString()
            canvas.drawText(shown, x, baseline, text)
            return text.measureText(shown)
        }

        fun chip(str: String, x: Float, top: Float, size: Float, fill: Int, color: Int, alignRight: Boolean = false): Float {
            text.typeface = Typeface.create(font, Typeface.BOLD)
            text.textSize = sp(size)
            val w = text.measureText(str) + dp(20f)
            val h = text.textSize + dp(8f)
            val left = if (alignRight) x - w else x
            paint.color = fill
            canvas.drawRoundRect(RectF(left, top, left + w, top + h), dp(12f), dp(12f), paint)
            text.color = color
            canvas.drawText(str, left + dp(10f), top + dp(4f) + text.textSize * 0.82f, text)
            return h
        }

        fun refresh(cx: Float, cy: Float) {
            if (!s.showRefresh) return
            paint.color = 0x33FFFFFF
            canvas.drawCircle(cx, cy, dp(16f), paint)
            paint.color = hero
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = dp(1.6f)
            canvas.drawArc(RectF(cx - dp(5f), cy - dp(5f), cx + dp(5f), cy + dp(5f)), -60f, 300f, false, paint)
            paint.style = Paint.Style.FILL
        }

        fun rows(top: Float, count: Int) {
            var y = top
            for (c in samples.take(count)) {
                val (label, fill, color) = when (c.mark) {
                    "present" -> Triple("Present", 0xFFE3F6EA.toInt(), 0xFF16723F.toInt())
                    "absent" -> Triple("Absent", 0xFFFFEBE6.toInt(), 0xFFB42A0E.toInt())
                    else -> Triple("Not marked yet", 0xFFF1F1EE.toInt(), 0xFF55555F.toInt())
                }
                text.typeface = Typeface.create(font, Typeface.BOLD)
                text.textSize = sp(11f)
                val chipW = text.measureText(label) + dp(20f)
                val rowH = dp(ROW_H * scale)
                line(c.title, pad, y + rowH * 0.68f, 14f, onSheet, maxWidth = right - pad - chipW - dp(8f))
                chip(label, right, y + (rowH - (text.textSize + dp(8f))) / 2, 11f, fill, color, alignRight = true)
                y += rowH
            }
        }

        val room = if (s.showRoom) "11:30 am · E-307" else "11:30 am"
        when (s.layout) {
            WidgetLayout.FULL -> {
                val top = dp(14f)
                chip("Next", pad, top, 12f, 0x2EFFFFFF, hero)
                refresh(right - dp(16f), top + dp(14f))
                line("Linear Algebra", pad, top + dp(32f) + sp(18f), 18f, hero, bold = true)
                line(room, pad, top + dp(36f) + sp(18f) + sp(13f), 13f, heroSoft)
                val sheetTop = dp(HERO_H * scale)
                line("Today's attendance", pad, sheetTop + dp(14f) + sp(12f), 12f, sheetMuted, bold = true)
                if (s.showChecked) {
                    text.textSize = sp(12f)
                    val label = "Checked 2 min ago"
                    line(label, right - text.measureText(label), sheetTop + dp(14f) + sp(12f), 12f, sheetMuted)
                }
                rows(sheetTop + dp(20f) + sp(12f), 3)
            }
            WidgetLayout.NEXT -> {
                val top = dp(14f)
                chip("Next", pad, top, 12f, 0x2EFFFFFF, hero)
                refresh(right - dp(16f), top + dp(14f))
                line("Linear Algebra", pad, top + dp(38f) + sp(22f), 22f, hero, bold = true)
                line(room, pad, top + dp(42f) + sp(22f) + sp(15f), 15f, heroSoft)
                chip("Today: 1 present · 1 absent · 1 not marked", pad, top + dp(52f) + sp(22f) + sp(15f), 11f, 0x2EFFFFFF, hero)
                if (s.showChecked) line("Checked 2 min ago", pad, height - dp(14f), 11f, heroSoft)
            }
            WidgetLayout.LIST -> {
                val band = dp(BAND_H * scale)
                line("Today's attendance", pad, band / 2 + (if (s.showChecked) 0f else sp(5f)), 14f, hero, bold = true)
                if (s.showChecked) line("Checked 2 min ago", pad, band / 2 + sp(13f), 11f, heroSoft)
                refresh(right - dp(16f), band / 2)
                rows(band + dp(8f), 3)
            }
        }
    }
}
