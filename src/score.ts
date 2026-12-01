import { H, W, palette, redraw, blank } from "./paint";

import drawings from "../art/drawings.json";

export const strokeArt = new Map(drawings.map(d => [d.id, d]));
export function drawReference(id: string) {
  const drawing = strokeArt.get(id);
  if (!drawing) return;
  const base = blank();
  for (const layer of drawing.layers ?? []) {
    const color = parseInt(layer.fill, 16);
    const rgba = [color >> 16, (color >> 8) & 255, color & 255, 255];
    for (let y = 0; y < H; y++) {
      const cuts: number[] = [];
      let prev = layer.points[layer.points.length - 1];
      for (const next of layer.points) {
        if ((prev[1] > y) !== (next[1] > y)) {
          cuts.push(prev[0] + (y + 0.5 - prev[1]) * (next[0] - prev[0]) / (next[1] - prev[1]));
        }
        prev = next;
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const end = Math.min(W, Math.ceil(cuts[i + 1] - 0.5));
        for (let x = Math.max(0, Math.ceil(cuts[i] - 0.5)); x < end; x++)
          base.data.set(rgba, (y * W + x) * 4);
      }
    }
  }
  return redraw(drawing.strokes.flatMap(({color, size, points}) =>
    points.map(([x, y], i) => ({x, y, color, size, tool: 0, t: 0, begin: i === 0}))
  ), base);
}

type Reference = {
  target: Uint8ClampedArray;
  colors: number[];
};
const cache = new Map<string, Promise<Reference>>();
async function readPixels(id: string) {
  const drawing = drawReference(id);
  if (drawing) return drawing.data;
  const image = new Image();
  image.src = "/art/" + id + ".png";
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, W, H).data;
}
export function reference(id: string) {
  let result = cache.get(id);
  if (!result) {
    result = readPixels(id).then(target => {
      // Show the dominant distinct colors. The eyedropper still reaches every pixel.
      const frequency = new Map<number, number>();
      for (let i = 0; i < target.length; i += 4) {
        const packed = target[i] * 65536 + target[i + 1] * 256 + target[i + 2];
        frequency.set(packed, (frequency.get(packed) ?? 0) + 1);
      }
      const distinct: number[] = [];
      for (const [color] of [...frequency].sort((a, b) => b[1] - a[1])) {
        if (
          distinct.every((prev) =>
            [16, 8, 0].some(
              (shift) =>
                Math.abs(((prev >> shift) & 255) - ((color >> shift) & 255)) >
                28,
            ),
          )
        ) {
          distinct.push(color);
        }
        if (distinct.length === 6) break;
      }
      const colors = distinct.map((packed) => {
        const index = palette.indexOf(
          "#" + packed.toString(16).padStart(6, "0"),
        );
        return index >= 0 ? index : palette.length + packed;
      });
      return { target, colors };
    });
    cache.set(id, result);
  }
  return result;
}
