package com.ensydo.wear

import android.content.Context
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.ListenableFuture

/** The tile: how many tasks today (a tap opens Today) and a button for a new task (speak). */
class TodayTile : TileService() {

    override fun onTileRequest(req: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> {
        val tile = TileBuilders.Tile.Builder()
            .setResourcesVersion(RESOURCES)
            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout(this, Repo.load(this))))
            .build()
        return CallbackToFutureAdapter.getFuture { it.set(tile); "tile" }
    }

    @Deprecated("Tiles before 1.4 ask for resources this way")
    override fun onTileResourcesRequest(req: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        CallbackToFutureAdapter.getFuture { it.set(ResourceBuilders.Resources.Builder().setVersion(RESOURCES).build()); "resources" }

    companion object {
        private const val RESOURCES = "1"
        /** The brand, dark theme (apps/web/src/lib/brand.ts): its solid for the +, its text colour */
        private const val BRAND = 0xFF006BA9.toInt()
        private const val BRAND_TEXT = 0xFF45A6EF.toInt()
        private const val ON_BRAND = 0xFFFFFFFF.toInt()
        private const val MUTED = 0xFFC9C5C2.toInt()

        fun update(c: Context) {
            try {
                getUpdater(c).requestUpdate(TodayTile::class.java)
            } catch (_: Exception) {
                // no tile system (a test)
            }
        }

        private fun open(c: Context, capture: Boolean): ModifiersBuilders.Clickable {
            val activity = ActionBuilders.AndroidActivity.Builder()
                .setPackageName(c.packageName)
                .setClassName(MainActivity::class.java.name)
            if (capture) activity.addKeyToExtraMapping(MainActivity.EXTRA_CAPTURE, ActionBuilders.AndroidBooleanExtra.Builder().setValue(true).build())
            else activity.addKeyToExtraMapping(MainActivity.EXTRA_OPEN, ActionBuilders.AndroidStringExtra.Builder().setValue("today").build())
            return ModifiersBuilders.Clickable.Builder()
                .setId(if (capture) "capture" else "open")
                .setOnClick(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build())
                .build()
        }

        private fun text(s: String, size: Float, color: Int, bold: Boolean = false) =
            LayoutElementBuilders.Text.Builder()
                .setText(s)
                .setMaxLines(2)
                .setMultilineAlignment(LayoutElementBuilders.TEXT_ALIGN_CENTER)
                .setFontStyle(
                    LayoutElementBuilders.FontStyle.Builder()
                        .setSize(sp(size))
                        .setColor(argb(color))
                        .setWeight(if (bold) LayoutElementBuilders.FONT_WEIGHT_BOLD else LayoutElementBuilders.FONT_WEIGHT_NORMAL)
                        .build()
                )
                .build()

        private fun spacer(h: Float) = LayoutElementBuilders.Spacer.Builder().setHeight(dp(h)).build()

        fun layout(c: Context, s: Repo.State): LayoutElementBuilders.LayoutElement {
            val r = c.resources
            val col = LayoutElementBuilders.Column.Builder()
                .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            if (s.view.ready) {
                val n = s.today.size
                col.addContent(text(r.getString(R.string.today), 14f, MUTED))
                    .addContent(text("$n", 44f, BRAND_TEXT, bold = true))
                    .addContent(text(r.getQuantityString(R.plurals.today_count, n), 14f, MUTED))
            } else {
                col.addContent(text(r.getString(R.string.app_name), 18f, BRAND_TEXT, bold = true))
                    .addContent(spacer(4f))
                    .addContent(text(r.getString(R.string.open_phone), 13f, MUTED))
            }
            col.addContent(spacer(10f))
            col.addContent(
                LayoutElementBuilders.Box.Builder()
                    .setWidth(dp(112f))
                    .setHeight(dp(44f))
                    .setModifiers(
                        ModifiersBuilders.Modifiers.Builder()
                            .setClickable(open(c, capture = true))
                            .setBackground(
                                ModifiersBuilders.Background.Builder()
                                    .setColor(argb(BRAND))
                                    .setCorner(ModifiersBuilders.Corner.Builder().setRadius(dp(22f)).build())
                                    .build()
                            )
                            .setSemantics(ModifiersBuilders.Semantics.Builder().setContentDescription(r.getString(R.string.new_task)).build())
                            .build()
                    )
                    .addContent(text("+ " + r.getString(R.string.add), 15f, ON_BRAND, bold = true))
                    .build()
            )
            return LayoutElementBuilders.Box.Builder()
                .setWidth(expand())
                .setHeight(expand())
                .setModifiers(ModifiersBuilders.Modifiers.Builder().setClickable(open(c, capture = false)).build())
                .addContent(col.build())
                .build()
        }
    }
}
