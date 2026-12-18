// pnpm --filter @lot-agent/desktop run icons
// Use the server's existing sharp installation only when regenerating the
// checked-in PNGs. Packaging converts icon.png into native ICNS / ICO files.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sharp = createRequire(new URL("../../server/package.json", import.meta.url))("sharp");
const outDir = fileURLToPath(new URL("../build/", import.meta.url));
const source = fileURLToPath(new URL("../../web/src/assets/lot/app-icon.svg", import.meta.url));

// Keep the SVG's rounded silhouette within the macOS Dock icon grid.
await sharp(source)
  .resize(824, 824)
  .extend({ top: 100, right: 100, bottom: 100, left: 100, background: "transparent" })
  .png()
  .toFile(path.join(outDir, "icon.png"));
await sharp(source).resize(32, 32).png().toFile(path.join(outDir, "tray-icon.png"));

// macOS tints the template's alpha mask according to the menu bar background.
for (const scale of [1, 2]) {
  const name = scale === 1 ? "tray-iconTemplate.png" : "tray-iconTemplate@2x.png";
  await sharp(path.join(outDir, "tray-iconTemplate.svg"), { density: 72 * scale })
    .png()
    .toFile(path.join(outDir, name));
}
console.log("Brand icons written to", outDir);
