import { defineHastPlugin } from "satteri"

/**
 * Markdown images are emitted at intrinsic size (up to ~2880px) for a
 * ~832px-wide prose column. Cap the requested width at 1600px here,
 * where it becomes Astro's __ASTRO_IMAGE_ marker props, so getImage()
 * downscales instead of serving the intrinsic file.
 */
const MAX_WIDTH = 1600

export const contentImages = defineHastPlugin({
  name: "content-images",
  element: {
    filter: ["img"],
    visit(node, ctx) {
      const width = node.properties.width
      if (typeof width !== "number" || width <= MAX_WIDTH) return
      const height = node.properties.height
      ctx.setProperty(node, "width", MAX_WIDTH)
      if (typeof height === "number") {
        ctx.setProperty(
          node,
          "height",
          Math.round(MAX_WIDTH * (height / width)),
        )
      }
    },
  },
})
