export const W = 200,
  H = 120;
export const palette = [
  "#364e43",
  "#b84e33",
  "#ebba47",
  "#97a75b",
  "#e6d9b5",
  "#473b34",
  "#f9b1b0",
  "#fffdf5",
];
const rgb = palette.map((c) =>
  [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)),
);
export type Mark = {
  x: number;
  y: number;
  tool: number;
  color: number;
  size: number;
  begin?: boolean;
  t: number;
};
export function blank(height = H) {
  const image = new ImageData(W, height);
  for (let i = 0; i < image.data.length; i += 4)
    image.data.set([255, 253, 245, 255], i);
  return image;
}
// Integer stamps are shared with the scoring renderer in render.go.
export function stamp(
  im: ImageData,
  m: Mark,
  previous: Mark | undefined,
  index: number,
) {
  const from = m.begin || !previous || previous.tool === 5 ? m : previous;
  const steps = Math.max(1, Math.abs(m.x - from.x), Math.abs(m.y - from.y));
  const r = m.tool === 1 ? Math.max(1, Math.floor(m.size / 3)) : m.size;
  const packed = m.color - palette.length;
  const color =
    m.tool === 4
      ? rgb[7]
      : (rgb[m.color] ?? [packed >> 16, (packed >> 8) & 255, packed & 255]);
  for (let s = 1; s <= steps; s++) {
    const x = Math.round(from.x + ((m.x - from.x) * s) / steps),
      y = Math.round(from.y + ((m.y - from.y) * s) / steps);
    for (let yy = Math.max(0, y - r); yy <= Math.min(im.height - 1, y + r); yy++)
      for (let xx = Math.max(0, x - r); xx <= Math.min(W - 1, x + r); xx++) {
        if ((xx - x) ** 2 + (yy - y) ** 2 > r * r) continue;
        if (m.tool === 3 && (xx * 31 + yy * 97 + index * 53 + s * 7) % 19 !== 0)
          continue;
        const pos = (yy * W + xx) * 4;
        for (let k = 0; k < 3; k++)
          im.data[pos + k] =
            m.tool === 2
              ? (im.data[pos + k] * 3 + color[k] + 2) >> 2
              : color[k];
      }
  }
}
export function redraw(marks: Mark[], im = blank()) {
  const groups: number[][] = [];
  marks.forEach((m, i) => {
    if (m.tool === 5) {
      groups.pop();
      return;
    }
    if (m.begin || !groups.length) groups.push([]);
    groups[groups.length - 1].push(i);
  });
  for (const group of groups)
    group.forEach((i, j) =>
      stamp(im, marks[i], j ? marks[group[j - 1]] : undefined, i),
    );
  return im;
}
