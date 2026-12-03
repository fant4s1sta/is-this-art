import { H, W, palette, redraw, blank } from "./paint";

type Point = [number, number];
type Drawing = {
  name: string;
  layers?: { fill: string; points: Point[] }[];
  strokes: { color: number; size: number; points: Point[] }[];
};

function drawReference(drawing: Drawing) {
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

async function loadReference(id: string) {
  const response = await fetch("/art/" + encodeURIComponent(id));
  if (!response.ok) throw new Error("Artwork request failed: " + response.status);
  const drawing: Drawing = await response.json();
  const image = drawReference(drawing);
  const target = image.data;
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
  return { id, name: drawing.name, image, colors };
}

export type Reference = Awaited<ReturnType<typeof loadReference>>;
let cached: { id: string; result: Promise<Reference> } | undefined;
export function reference(id: string) {
  if (cached?.id === id) return cached.result;
  const result = loadReference(id).catch(error => {
    if (cached?.result === result) cached = undefined;
    throw error;
  });
  cached = { id, result };
  return result;
}
