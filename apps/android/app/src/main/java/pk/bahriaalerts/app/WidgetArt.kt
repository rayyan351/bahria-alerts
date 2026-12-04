package pk.bahriaalerts.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/*
 * The widget's background, drawn as one bitmap: the backdrop (gradient or photo) and, below the
 * class, the attendance sheet, inside the chosen corners. One drawing for the widget and the
 * in-app preview, so the preview shows exactly what the widget will.
 *
 * Bitmaps travel to the home screen in one Binder transaction (about 1 MB at most), so the drawing
 * is sized to stay well under that whatever the widget's size.
 */
object WidgetArt {
    /** Bytes the background may take. ARGB: 4 bytes a pixel. */
    private const val BUDGET_BYTES = 640_000

    /** The saved photo: app-private, re-encoded, at most this many pixels on its longest side. */
    private const val PHOTO_FILE = "widget_photo.jpg"
    private const val PHOTO_MAX_SIDE = 1280
    private const val PHOTO_MAX_BYTES = 25L * 1024 * 1024
    private const val PHOTO_MAX_PIXELS = 60_000_000L

    val SHEET_LIGHT = Color.WHITE
    val SHEET_DARK = 0xFF1B1B20.toInt()
    val SHEET_GLASS = 0xE0FFFFFF.toInt() // 88% white

    /** Pixels per dp for a background of this size in dp, within the budget, at most 2. */
    fun scaleFor(widthDp: Float, heightDp: Float): Float {
        val area = max(1f, widthDp * heightDp)
        return min(2f, sqrt(BUDGET_BYTES / (4f * area))).coerceAtLeast(0.5f)
    }

    /**
     * Draws the background. `heroDp`: how tall the backdrop part is; below it is the sheet. Pass the
     * full height for a backdrop-only layout.
     */
    fun background(context: Context, style: WidgetStyle, widthDp: Float, heightDp: Float, heroDp: Float): Bitmap {
        val scale = scaleFor(widthDp, heightDp)
        val w = max(1, (widthDp * scale).roundToInt())
        val h = max(1, (heightDp * scale).roundToInt())
        val hero = (heroDp * scale).roundToInt().coerceIn(0, h)
        val radius = style.corners.dp * scale

        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val clip = Path().apply { addRoundRect(RectF(0f, 0f, w.toFloat(), h.toFloat()), radius, radius, Path.Direction.CW) }
        canvas.clipPath(clip)

        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        val photo = if (style.usesPhoto) loadPhoto(context, w, h) else null
        val full = Rect(0, 0, w, h)

        if (photo != null) {
            canvas.drawBitmap(photo, centerCrop(photo.width, photo.height, w, h), full, paint)
            photo.recycle()
            // Darken the backdrop so white text stays readable on any photo.
            paint.shader = null
            paint.color = Color.argb((style.photoDim.coerceIn(WidgetStyle.MIN_DIM, WidgetStyle.MAX_DIM) * 255) / 100, 0, 0, 0)
            canvas.drawRect(0f, 0f, w.toFloat(), hero.toFloat(), paint)
        } else {
            val (start, end) = if (style.backdrop == Backdrop.PHOTO) Backdrop.VIOLET.start to Backdrop.VIOLET.end else style.colors
            paint.shader = LinearGradient(0f, 0f, w.toFloat(), max(hero, 1).toFloat(), start, end, Shader.TileMode.CLAMP)
            canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)
            // A soft glow in the top corner, like the app's hero.
            val glow = max(w, hero) * 0.7f
            paint.shader = RadialGradient(w * 0.9f, 0f, glow, Color.argb(60, 255, 255, 255), Color.TRANSPARENT, Shader.TileMode.CLAMP)
            canvas.drawRect(0f, 0f, w.toFloat(), hero.toFloat(), paint)
        }

        if (hero < h) {
            paint.shader = null
            paint.color = sheetColor(style)
            canvas.drawRect(0f, hero.toFloat(), w.toFloat(), h.toFloat(), paint)
        }
        return bitmap
    }

    fun sheetColor(style: WidgetStyle): Int = when (style.sheet) {
        Sheet.LIGHT -> SHEET_LIGHT
        Sheet.DARK -> SHEET_DARK
        Sheet.GLASS -> SHEET_GLASS
    }

    /** The part of a photo that fills the target without stretching: its middle. */
    private fun centerCrop(pw: Int, ph: Int, w: Int, h: Int): Rect {
        val target = w.toFloat() / h
        return if (pw.toFloat() / ph > target) {
            val cw = (ph * target).roundToInt()
            Rect((pw - cw) / 2, 0, (pw - cw) / 2 + cw, ph)
        } else {
            val ch = (pw / target).roundToInt()
            Rect(0, (ph - ch) / 2, pw, (ph - ch) / 2 + ch)
        }
    }

    private fun photoFile(context: Context) = File(context.applicationContext.filesDir, PHOTO_FILE)

    /** The saved photo, decoded at about the size it is drawn. Null if there is none or it can't be read. */
    private fun loadPhoto(context: Context, w: Int, h: Int): Bitmap? = try {
        val file = photoFile(context)
        if (!file.exists()) {
            null
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= w && bounds.outHeight / (sample * 2) >= h) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }
    } catch (_: Throwable) {
        null
    }

    sealed class Import {
        data object Ok : Import()
        data class Refused(val reason: String) : Import()
    }

    /**
     * Copies a photo the student picked into app-private storage: size-checked before decoding,
     * decoded small (no huge allocations, no decompression bombs), re-encoded as JPEG, which also
     * drops its metadata (location and the like). Written to a temporary file first, then swapped in.
     * Slow: call off the main thread.
     */
    fun importPhoto(context: Context, uri: Uri): Import {
        val resolver = context.contentResolver
        val size = resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null
        }
        if (size != null && size > PHOTO_MAX_BYTES) return Import.Refused("That photo is too big. Pick one under 25 MB.")

        val bitmap = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                // ImageDecoder also turns the photo the right way up.
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
                    val (iw, ih) = info.size.width to info.size.height
                    if (iw <= 0 || ih <= 0 || iw.toLong() * ih > PHOTO_MAX_PIXELS) throw IllegalArgumentException("too many pixels")
                    val k = min(1f, PHOTO_MAX_SIDE.toFloat() / max(iw, ih))
                    decoder.setTargetSize(max(1, (iw * k).roundToInt()), max(1, (ih * k).roundToInt()))
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            } else {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth.toLong() * bounds.outHeight > PHOTO_MAX_PIXELS) return Import.Refused("That file isn't a photo we can use.")
                var sample = 1
                while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PHOTO_MAX_SIDE) sample *= 2
                resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
            }
        } catch (_: Throwable) {
            null
        } ?: return Import.Refused("That file isn't a photo we can use.")

        return try {
            val tmp = File(context.applicationContext.filesDir, "$PHOTO_FILE.tmp")
            tmp.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
            if (!tmp.renameTo(photoFile(context))) {
                tmp.delete()
                Import.Refused("Couldn't save the photo. Try again.")
            } else {
                Import.Ok
            }
        } catch (_: Throwable) {
            Import.Refused("Couldn't save the photo. Try again.")
        } finally {
            bitmap.recycle()
        }
    }

    fun deletePhoto(context: Context) {
        photoFile(context).delete()
    }
}
