package pk.bahriaalerts.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetStyleTest {
    @Test
    fun `a saved style reads back the same`() {
        val style = WidgetStyle(
            layout = WidgetLayout.LIST, backdrop = Backdrop.CUSTOM, customStart = 0xFF22D3EE.toInt(), customEnd = 0xFF0F766E.toInt(),
            photoDim = 55, photoVersion = 123L, sheet = Sheet.GLASS, corners = Corners.SQUARE,
            largeText = true, showRoom = false, showRefresh = false, showChecked = false,
        )
        assertEquals(style, WidgetStyle.fromJson(style.toJson()))
    }

    @Test
    fun `anything unreadable falls back to the default, value by value`() {
        assertEquals(WidgetStyle(), WidgetStyle.fromJson(null))
        assertEquals(WidgetStyle(), WidgetStyle.fromJson("not json"))
        val read = WidgetStyle.fromJson("""{"layout":"HUGE","sheet":"DARK","photoDim":500,"photoVersion":-4,"customStart":255}""")
        assertEquals(WidgetLayout.FULL, read.layout)
        assertEquals(Sheet.DARK, read.sheet)
        assertEquals(WidgetStyle.MAX_DIM, read.photoDim)
        assertEquals(0L, read.photoVersion)
        assertEquals(0xFF0000FF.toInt(), read.customStart) // made opaque
    }

    @Test
    fun `hex colours are checked strictly`() {
        assertEquals(0xFF5B5BF6.toInt(), WidgetStyle.parseHex("#5b5bf6"))
        assertEquals(0xFF5B5BF6.toInt(), WidgetStyle.parseHex(" 5B5BF6 "))
        assertNull(WidgetStyle.parseHex("#5B5BF"))
        assertNull(WidgetStyle.parseHex("#5B5BF6FF"))
        assertNull(WidgetStyle.parseHex("red"))
    }

    @Test
    fun `a photo backdrop with no photo is not a photo`() {
        assertEquals(false, WidgetStyle(backdrop = Backdrop.PHOTO, photoVersion = 0L).usesPhoto)
        assertEquals(true, WidgetStyle(backdrop = Backdrop.PHOTO, photoVersion = 9L).usesPhoto)
    }
}
