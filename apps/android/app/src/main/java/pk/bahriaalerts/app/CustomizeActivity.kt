package pk.bahriaalerts.app

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CompoundButton
import android.widget.EditText
import android.widget.FrameLayout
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
 * to every Bahria Alerts widget.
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Opened while adding a widget: say yes up front, so backing out never cancels the widget.
        if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        setContentView(R.layout.activity_customize)
        preview = findViewById(R.id.preview)
        style = savedInstanceState?.getString(STATE)?.let(WidgetStyle::fromJson) ?: Store.style(this)
        build()
        render()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE, style.toJson())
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

        val backdrops = findViewById<LinearLayout>(R.id.backdrops)
        Backdrop.entries.forEach { b -> backdrops.addView(backdropOption(b)) }

        swatches(findViewById(R.id.startSwatches)) { update(style.copy(backdrop = Backdrop.CUSTOM, customStart = it)) }
        swatches(findViewById(R.id.endSwatches)) { update(style.copy(backdrop = Backdrop.CUSTOM, customEnd = it)) }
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

    private fun <T> segments(group: RadioGroup, options: List<Pair<String, T>>, current: () -> T, onPick: (T) -> Unit) {
        options.forEachIndexed { i, (label, value) ->
            val button = RadioButton(this, null, 0, R.style.Segment).apply {
                id = View.generateViewId()
                text = label
                tag = value
                layoutParams = RadioGroup.LayoutParams(0, (44 * density).toInt(), 1f).apply { if (i > 0) marginStart = (6 * density).toInt() }
            }
            group.addView(button)
        }
        group.setOnCheckedChangeListener { g, checkedId ->
            @Suppress("UNCHECKED_CAST")
            val value = g.findViewById<RadioButton>(checkedId)?.tag as T? ?: return@setOnCheckedChangeListener
            onPick(value)
        }
        segmentSync += {
            for (i in 0 until group.childCount) {
                val child = group.getChildAt(i) as RadioButton
                if (child.tag == current() && !child.isChecked) child.isChecked = true
            }
        }
    }

    private fun circle(start: Int, end: Int, selected: Boolean): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(start, end)).apply {
            shape = GradientDrawable.OVAL
            if (selected) setStroke((3 * density).toInt(), getColor(R.color.text)) else setStroke((1 * density).toInt(), getColor(R.color.hairline))
        }

    private val backdropViews = mutableMapOf<Backdrop, View>()

    private fun backdropOption(b: Backdrop): View {
        val size = (48 * density).toInt()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, 0, (12 * density).toInt(), 0)
            contentDescription = b.label
            isClickable = true
            setOnClickListener {
                if (b == Backdrop.PHOTO && style.photoVersion == 0L) pickPhoto() else update(style.copy(backdrop = b))
            }
        }
        val dot = FrameLayout(this).apply { layoutParams = LinearLayout.LayoutParams(size, size) }
        if (b == Backdrop.CUSTOM || b == Backdrop.PHOTO) {
            dot.addView(TextView(this).apply {
                text = if (b == Backdrop.CUSTOM) "+" else "▣"
                setTextColor(Color.WHITE)
                textSize = 18f
                gravity = Gravity.CENTER
                layoutParams = FrameLayout.LayoutParams(size, size)
            })
        }
        column.addView(dot)
        column.addView(TextView(this).apply {
            text = b.label
            textSize = 12f
            setTextColor(getColor(R.color.text_2))
            setPadding(0, (4 * density).toInt(), 0, 0)
        })
        backdropViews[b] = dot
        return column
    }

    private val swatchRows = mutableListOf<Pair<LinearLayout, () -> Int>>()

    private fun swatches(row: LinearLayout, onPick: (Int) -> Unit) {
        val size = (34 * density).toInt()
        WidgetStyle.SWATCHES.forEach { c ->
            row.addView(View(this).apply {
                layoutParams = LinearLayout.LayoutParams(size, size).apply { marginEnd = (8 * density).toInt() }
                contentDescription = WidgetStyle.hex(c)
                tag = c
                setOnClickListener { onPick(c) }
            })
        }
        swatchRows += row to { if (row.id == R.id.startSwatches) style.customStart else style.customEnd }
    }

    private fun hexField(field: EditText, onValid: (Int) -> Unit) {
        field.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (hexEditing) return
                val color = WidgetStyle.parseHex(s?.toString().orEmpty())
                field.error = if (color == null && (s?.length ?: 0) >= 6) "Use six hex digits, like #5B5BF6" else null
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

    private fun show() {
        preview.style = style
        segmentSync.forEach { it() }
        backdropViews.forEach { (b, view) ->
            val (start, end) = when (b) {
                Backdrop.CUSTOM -> style.customStart to style.customEnd
                Backdrop.PHOTO -> 0xFF3F3F46.toInt() to 0xFF111114.toInt()
                else -> b.start to b.end
            }
            view.background = circle(start, end, style.backdrop == b)
        }
        swatchRows.forEach { (row, selected) ->
            for (i in 0 until row.childCount) {
                val v = row.getChildAt(i)
                val c = v.tag as Int
                v.background = circle(c, c, c == selected())
            }
        }
        findViewById<View>(R.id.customPanel).visibility = if (style.backdrop == Backdrop.CUSTOM) View.VISIBLE else View.GONE
        findViewById<View>(R.id.photoPanel).visibility = if (style.backdrop == Backdrop.PHOTO) View.VISIBLE else View.GONE
        findViewById<Button>(R.id.choosePhoto).setText(if (style.photoVersion > 0) R.string.change_photo else R.string.choose_photo)
        findViewById<SeekBar>(R.id.photoDim).progress = style.photoDim - WidgetStyle.MIN_DIM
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
        var saved = style
        // A photo that isn't used any more is deleted, not kept around.
        if (saved.backdrop != Backdrop.PHOTO && saved.photoVersion > 0) {
            WidgetArt.deletePhoto(this)
            saved = saved.copy(photoVersion = 0L)
        }
        if (saved.backdrop == Backdrop.PHOTO && saved.photoVersion == 0L) saved = saved.copy(backdrop = Backdrop.VIOLET)
        Store.setStyle(this, saved)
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
