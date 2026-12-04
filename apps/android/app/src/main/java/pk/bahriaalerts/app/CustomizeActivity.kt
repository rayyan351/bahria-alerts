package pk.bahriaalerts.app

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.widget.Button
import android.widget.CompoundButton
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.glance.appwidget.updateAll
import kotlinx.coroutines.runBlocking
import kotlin.concurrent.thread

/**
 * Customize widget: layout, background (theme, two colours, or a photo), the sheet under the class,
 * corners, text size and what to show. Every change shows in the preview at once; Save applies it
 * to every Bahria Alerts widget. Leaving without Save changes nothing (a photo picked here is kept
 * aside until Save, see [WidgetArt.importPhoto]).
 *
 * Also the widget's configuration screen: Android 12+ offers it on a long press ("Customize"); on
 * Android 8 to 11 it opens when the widget is added, and leaving it still adds the widget.
 */
class CustomizeActivity : Activity() {
    private var style = WidgetStyle()
    private lateinit var preview: WidgetPreview
    private val density get() = resources.displayMetrics.density
    private var hexEditing = false
    /** True while [render] sets the controls, so their listeners don't take it for the student's choice. */
    private var rendering = false
    private var saved = false
    private var thumb: Bitmap? = null

    private fun px(dp: Float) = (dp * density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Opened while adding a widget: say yes up front, so backing out never cancels the widget.
        if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        setContentView(R.layout.activity_customize)
        preview = findViewById(R.id.preview)
        // On short phones a smaller preview leaves room for the choices.
        if (resources.configuration.screenHeightDp < 700) preview.layoutParams = preview.layoutParams.apply { height = px(196f) }
        style = savedInstanceState?.getString(STATE)?.let(WidgetStyle::fromJson) ?: Store.style(this)
        build()
        render()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE, style.toJson())
    }

    override fun onDestroy() {
        // Left without saving: the widget keeps its photo, and one picked here is dropped.
        if (isFinishing && !saved) WidgetArt.discardPending(this)
        thumb?.recycle()
        super.onDestroy()
    }

    private fun update(next: WidgetStyle) {
        if (next == style) return
        style = next
        render()
    }

    /* ---------- building the controls ---------- */

    private fun build() {
        segments(findViewById(R.id.layoutChoice), WidgetLayout.entries.map { it.label to it }, { style.layout }) { update(style.copy(layout = it)) }
        segments(findViewById(R.id.sheetChoice), Sheet.entries.map { it.label to it }, { style.sheet }) { update(style.copy(sheet = it)) }
        segments(findViewById(R.id.cornersChoice), Corners.entries.map { it.label to it }, { style.corners }) { update(style.copy(corners = it)) }

        backdropGrid(findViewById(R.id.backdrops))

        swatches(findViewById(R.id.startSwatches), { style.customStart }) { update(style.copy(backdrop = Backdrop.CUSTOM, customStart = it)) }
        swatches(findViewById(R.id.endSwatches), { style.customEnd }) { update(style.copy(backdrop = Backdrop.CUSTOM, customEnd = it)) }
        hexField(findViewById(R.id.startHex)) { update(style.copy(backdrop = Backdrop.CUSTOM, customStart = it)) }
        hexField(findViewById(R.id.endHex)) { update(style.copy(backdrop = Backdrop.CUSTOM, customEnd = it)) }

        findViewById<Button>(R.id.choosePhoto).setOnClickListener { pickPhoto() }
        findViewById<SeekBar>(R.id.photoDim).apply {
            max = WidgetStyle.MAX_DIM - WidgetStyle.MIN_DIM
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {
                    if (fromUser) update(style.copy(photoDim = WidgetStyle.MIN_DIM + progress))
                }
                override fun onStartTrackingTouch(bar: SeekBar) = Unit
                override fun onStopTrackingTouch(bar: SeekBar) = Unit
            })
        }

        toggle(R.id.largeText) { update(style.copy(largeText = it)) }
        toggle(R.id.showRoom) { update(style.copy(showRoom = it)) }
        toggle(R.id.showRefresh) { update(style.copy(showRefresh = it)) }
        toggle(R.id.showChecked) { update(style.copy(showChecked = it)) }

        findViewById<Button>(R.id.reset).setOnClickListener { update(WidgetStyle(photoVersion = style.photoVersion)) }
        findViewById<Button>(R.id.save).setOnClickListener { save() }
    }

    private val segmentSync = mutableListOf<() -> Unit>()

    /** A row of equal pill buttons, one chosen. */
    private fun <T> segments(group: RadioGroup, options: List<Pair<String, T>>, current: () -> T, onPick: (T) -> Unit) {
        options.forEachIndexed { i, (label, value) ->
            val button = RadioButton(this, null, 0, R.style.Segment).apply {
                id = View.generateViewId()
                text = label
                tag = value
                // The style sets these too; a segment that can't be tapped is the bug v1.6 shipped with.
                isClickable = true
                isFocusable = true
                layoutParams = RadioGroup.LayoutParams(0, px(44f), 1f).apply { if (i > 0) marginStart = px(8f) }
            }
            group.addView(button)
        }
        group.setOnCheckedChangeListener { g, checkedId ->
            if (rendering) return@setOnCheckedChangeListener
            @Suppress("UNCHECKED_CAST")
            val value = g.findViewById<RadioButton>(checkedId)?.tag as T? ?: return@setOnCheckedChangeListener
            onPick(value)
        }
        segmentSync += {
            for (i in 0 until group.childCount) {
                val child = group.getChildAt(i) as RadioButton
                val on = child.tag == current()
                if (child.isChecked != on) child.isChecked = on
            }
        }
    }

    /* Background options: round swatches in a grid, a ring around the chosen one. */

    private class Option(val ring: FrameLayout, val inner: ImageView)

    private val backdropViews = mutableMapOf<Backdrop, Option>()

    private fun backdropGrid(container: LinearLayout) {
        Backdrop.entries.chunked(4).forEachIndexed { r, chunk ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { if (r > 0) topMargin = px(12f) }
            }
            chunk.forEach { row.addView(backdropOption(it)) }
            container.addView(row)
        }
    }

    private fun backdropOption(b: Backdrop): View {
        val ringSize = px(58f)
        val cell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            contentDescription = b.label
            isClickable = true
            isFocusable = true
            setOnClickListener {
                if (b == Backdrop.PHOTO && style.photoVersion == 0L) pickPhoto() else update(style.copy(backdrop = b))
            }
        }
        val ring = FrameLayout(this).apply { layoutParams = LinearLayout.LayoutParams(ringSize, ringSize) }
        val inner = ImageView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ringSize - px(10f), ringSize - px(10f), Gravity.CENTER)
            scaleType = ImageView.ScaleType.CENTER_CROP
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) = outline.setOval(0, 0, view.width, view.height)
            }
            clipToOutline = true
        }
        when (b) {
            Backdrop.CUSTOM -> inner.background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                gradientType = GradientDrawable.SWEEP_GRADIENT
                colors = intArrayOf(0xFF7472FF.toInt(), 0xFF38BDF8.toInt(), 0xFF34D399.toInt(), 0xFFFACC15.toInt(), 0xFFFB923C.toInt(), 0xFFF472B6.toInt(), 0xFF7472FF.toInt())
            }
            Backdrop.PHOTO -> {}
            else -> inner.background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(b.start, b.end)).apply { shape = GradientDrawable.OVAL }
        }
        ring.addView(inner)
        cell.addView(ring)
        cell.addView(TextView(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            gravity = Gravity.CENTER_HORIZONTAL
            text = b.label
            textSize = 12f
            setTextColor(getColor(R.color.text_2))
            setPadding(0, px(6f), 0, 0)
        })
        backdropViews[b] = Option(ring, inner)
        return cell
    }

    private fun ring(selected: Boolean) = if (!selected) null else GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.TRANSPARENT)
        setStroke(px(2.5f), getColor(R.color.text))
    }

    private fun dot(color: Int, size: Int? = null) = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
        setStroke(px(1f), getColor(R.color.hairline))
        size?.let { setSize(it, it) }
    }

    /** The photo option: the photo itself once there is one, else a photo icon. */
    private fun showPhotoOption(inner: ImageView) {
        thumb?.recycle()
        thumb = if (style.photoVersion > 0) WidgetArt.thumbnail(this, px(48f)) else null
        if (thumb != null) {
            inner.background = null
            inner.scaleType = ImageView.ScaleType.CENTER_CROP
            inner.setImageBitmap(thumb)
        } else {
            inner.background = dot(0xFF3F3F46.toInt())
            inner.scaleType = ImageView.ScaleType.CENTER
            inner.setImageResource(R.drawable.ic_photo)
        }
    }

    private val swatchRows = mutableListOf<Pair<LinearLayout, () -> Int>>()

    /** The preset colours, in two rows that fit the screen. */
    private fun swatches(grid: LinearLayout, current: () -> Int, onPick: (Int) -> Unit) {
        val perRow = (WidgetStyle.SWATCHES.size + 1) / 2
        WidgetStyle.SWATCHES.chunked(perRow).forEachIndexed { r, chunk ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { if (r > 0) topMargin = px(6f) }
            }
            chunk.forEach { c ->
                row.addView(FrameLayout(this).apply {
                    layoutParams = LinearLayout.LayoutParams(0, px(34f), 1f)
                    contentDescription = WidgetStyle.hex(c)
                    tag = c
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { onPick(c) }
                    // Child 0: the ring shown around the chosen colour; child 1: the colour.
                    addView(View(this@CustomizeActivity).apply { layoutParams = FrameLayout.LayoutParams(px(34f), px(34f), Gravity.CENTER) })
                    addView(View(this@CustomizeActivity).apply {
                        layoutParams = FrameLayout.LayoutParams(px(26f), px(26f), Gravity.CENTER)
                        background = dot(c)
                    })
                })
            }
            grid.addView(row)
            swatchRows += row to current
        }
    }

    private fun hexField(field: EditText, onValid: (Int) -> Unit) {
        field.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (hexEditing) return
                val color = WidgetStyle.parseHex(s?.toString().orEmpty())
                field.error = if (color == null && (s?.length ?: 0) >= 6) getString(R.string.hex_invalid) else null
                if (color != null) {
                    hexEditing = true
                    onValid(color)
                    hexEditing = false
                }
            }
        })
    }

    private fun toggle(id: Int, onChange: (Boolean) -> Unit) {
        findViewById<CompoundButton>(id).setOnCheckedChangeListener { _, checked -> if (!rendering) onChange(checked) }
    }

    /* ---------- showing the current style ---------- */

    private fun render() {
        rendering = true
        try {
            show()
        } finally {
            rendering = false
        }
    }

    private var shownPhotoVersion = -1L

    private fun show() {
        preview.style = style
        segmentSync.forEach { it() }
        findViewById<TextView>(R.id.layoutHint).setText(
            when (style.layout) {
                WidgetLayout.FULL -> R.string.hint_full
                WidgetLayout.NEXT -> R.string.hint_next
                WidgetLayout.LIST -> R.string.hint_list
            },
        )
        backdropViews.forEach { (b, o) -> o.ring.background = ring(style.backdrop == b) }
        if (shownPhotoVersion != style.photoVersion) {
            shownPhotoVersion = style.photoVersion
            backdropViews[Backdrop.PHOTO]?.let { showPhotoOption(it.inner) }
        }
        val custom = style.backdrop == Backdrop.CUSTOM
        swatchRows.forEach { (row, current) ->
            for (i in 0 until row.childCount) {
                val cell = row.getChildAt(i) as FrameLayout
                cell.getChildAt(0).background = ring(custom && cell.tag as Int == current())
            }
        }
        findViewById<View>(R.id.startChip).background = dot(style.customStart)
        findViewById<View>(R.id.endChip).background = dot(style.customEnd)
        findViewById<View>(R.id.customPanel).visibility = if (custom) View.VISIBLE else View.GONE
        findViewById<View>(R.id.photoPanel).visibility = if (style.backdrop == Backdrop.PHOTO) View.VISIBLE else View.GONE
        findViewById<Button>(R.id.choosePhoto).setText(if (style.photoVersion > 0) R.string.change_photo else R.string.choose_photo)
        findViewById<SeekBar>(R.id.photoDim).progress = style.photoDim - WidgetStyle.MIN_DIM
        findViewById<TextView>(R.id.photoDimValue).text = "${style.photoDim}%"
        if (!hexEditing) {
            hexEditing = true
            setHex(R.id.startHex, style.customStart)
            setHex(R.id.endHex, style.customEnd)
            hexEditing = false
        }
        findViewById<CompoundButton>(R.id.largeText).isChecked = style.largeText
        findViewById<CompoundButton>(R.id.showRoom).isChecked = style.showRoom
        findViewById<CompoundButton>(R.id.showRefresh).isChecked = style.showRefresh
        findViewById<CompoundButton>(R.id.showChecked).isChecked = style.showChecked
    }

    private fun setHex(id: Int, color: Int) {
        val field = findViewById<EditText>(id)
        val text = WidgetStyle.hex(color)
        if (field.text.toString() != text && !field.hasFocus()) field.setText(text)
    }

    /* ---------- photo ---------- */

    /** The system photo picker: the app sees only the one photo chosen, and needs no storage permission. */
    private fun pickPhoto() {
        val pick = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES)
        } else {
            Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(pick, PICK_PHOTO)
        } catch (_: Exception) {
            Toast.makeText(this, "This phone has no photo picker.", Toast.LENGTH_LONG).show()
        }
    }

    @Deprecated("Activity result API; this screen is a plain Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        if (requestCode != PICK_PHOTO || resultCode != RESULT_OK || uri == null) return
        Toast.makeText(this, getString(R.string.photo_saving), Toast.LENGTH_SHORT).show()
        val app = applicationContext
        thread(name = "widget-photo") {
            val result = WidgetArt.importPhoto(app, uri)
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                when (result) {
                    is WidgetArt.Import.Ok -> update(style.copy(backdrop = Backdrop.PHOTO, photoVersion = System.currentTimeMillis()))
                    is WidgetArt.Import.Refused -> Toast.makeText(this, result.reason, Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    /* ---------- saving ---------- */

    private fun save() {
        var next = style
        if (next.backdrop == Backdrop.PHOTO) {
            if (!WidgetArt.commitPhoto(this)) {
                Toast.makeText(this, "Couldn't save the photo. Try again.", Toast.LENGTH_LONG).show()
                return
            }
            if (next.photoVersion == 0L || !WidgetArt.hasPhoto(this)) next = next.copy(backdrop = Backdrop.VIOLET, photoVersion = 0L)
        } else if (next.photoVersion > 0) {
            // A photo that isn't used any more is deleted, not kept around.
            WidgetArt.deletePhoto(this)
            next = next.copy(photoVersion = 0L)
        }
        saved = true
        Store.setStyle(this, next)
        val app = applicationContext
        // Widgets whose session ended redraw only when asked.
        thread(name = "widget-restyle") { runBlocking { TodayWidget().updateAll(app) } }
        Toast.makeText(this, getString(R.string.saved_toast), Toast.LENGTH_SHORT).show()
        finish()
    }

    private companion object {
        const val PICK_PHOTO = 41
        const val STATE = "style"
    }
}
