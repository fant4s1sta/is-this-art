import { H, W, palette } from "./paint";

type Reference = {
  target: Uint8ClampedArray;
  colors: number[];
};
const cache = new Map<string, Promise<Reference>>();
async function readPixels(path: string) {
  const image = new Image();
  image.src = path;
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
    result = readPixels("/art/" + id + ".png").then(target => {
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
