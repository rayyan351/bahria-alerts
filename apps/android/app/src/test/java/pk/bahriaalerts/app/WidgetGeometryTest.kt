package pk.bahriaalerts.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import pk.bahriaalerts.app.WidgetGeometry.Mode

class WidgetGeometryTest {
    private fun plan(layout: WidgetLayout, height: Float, classes: Int? = 4, large: Boolean = false, fontScale: Float = 1f) =
        WidgetGeometry.plan(WidgetStyle(layout = layout, largeText = large), height, classes, fontScale)

    @Test
    fun `every layout looks different, at every height`() {
        for (h in listOf(120f, 160f, 189f, 190f, 230f, 340f)) {
            val modes = WidgetLayout.entries.map { plan(it, h).mode }
            assertEquals("height $h: $modes", 3, modes.toSet().size)
        }
    }

    @Test
    fun `full keeps its classes on a short widget, with the compact backdrop`() {
        val short = plan(WidgetLayout.FULL, 150f)
        assertEquals(Mode.FULL_COMPACT, short.mode)
        assertEquals(WidgetGeometry.COMPACT_HERO_H, short.heroDp)
        assertTrue("rows on a short Full widget: ${short.rows}", short.rows >= 1)

        val tall = plan(WidgetLayout.FULL, 340f)
        assertEquals(Mode.FULL, tall.mode)
        assertEquals(WidgetGeometry.HERO_H, tall.heroDp)
        assertEquals(4, tall.rows)
    }

    @Test
    fun `next class is backdrop only, large when there is room`() {
        val tall = plan(WidgetLayout.NEXT, 230f)
        assertEquals(Mode.NEXT, tall.mode)
        assertEquals(230f, tall.heroDp)
        assertEquals(0, tall.rows)
        assertTrue(tall.big)
        assertTrue(!plan(WidgetLayout.NEXT, 120f).big)
    }

    @Test
    fun `attendance shows up to six rows under the band`() {
        assertEquals(Mode.LIST, plan(WidgetLayout.LIST, 340f, classes = 9).mode)
        assertEquals(WidgetGeometry.MAX_ROWS, plan(WidgetLayout.LIST, 400f, classes = 9).rows)
        assertEquals(4, plan(WidgetLayout.LIST, 340f, classes = 4).rows)
    }

    @Test
    fun `no data yet means a message, whatever the layout`() {
        for (layout in WidgetLayout.entries) {
            val p = plan(layout, 200f, classes = null)
            assertEquals(Mode.MESSAGE, p.mode)
            assertEquals(200f, p.heroDp)
        }
    }

    @Test
    fun `larger text and a big phone font size fit fewer rows, never more`() {
        val normal = plan(WidgetLayout.LIST, 200f, classes = 6).rows
        val large = plan(WidgetLayout.LIST, 200f, classes = 6, large = true).rows
        val bigFont = plan(WidgetLayout.LIST, 200f, classes = 6, fontScale = 1.3f).rows
        assertTrue("$large <= $normal", large <= normal)
        assertTrue("$bigFont < $normal", bigFont < normal)
        assertNotEquals(0, bigFont)
    }

    @Test
    fun `rows leave space for the more line when some are left out`() {
        // 3 rows fit exactly, but with 5 classes "+2 more" needs a line: 2 rows.
        assertEquals(3, WidgetGeometry.rowsThatFit(78f, 26f, 3))
        assertEquals(2, WidgetGeometry.rowsThatFit(78f, 26f, 5))
        assertEquals(0, WidgetGeometry.rowsThatFit(-5f, 26f, 5))
        assertEquals(0, WidgetGeometry.rowsThatFit(100f, 26f, 0))
    }
}
