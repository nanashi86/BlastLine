/**
 * Crops away blank margins around a logo, so it fills its slot in the header.
 * Transparent pixels and near-white pixels both count as blank.
 */
const MAX_WIDTH = 800;

export async function trimImage(file: Blob): Promise<Blob> {
  if (file.type === "image/gif") return file; // Keeps animation intact.
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return file;
  context.drawImage(bitmap, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let top = height, left = width, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const blank = data[i + 3] < 16 || (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245);
      if (blank) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return file;
  const pad = Math.round(Math.max(right - left, bottom - top) * 0.02);
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  const w = Math.min(width, right + pad + 1) - x, h = Math.min(height, bottom + pad + 1) - y;
  // The header shows logos at about 40px tall, so 800px wide is plenty, even on sharp screens.
  const scale = Math.min(1, MAX_WIDTH / w);
  if (scale === 1 && w >= width * 0.95 && h >= height * 0.95) return file; // Already tight and small.
  const out = document.createElement("canvas");
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  out.getContext("2d")?.drawImage(canvas, x, y, w, h, 0, 0, out.width, out.height);
  return new Promise((resolve) => out.toBlob((blob) => resolve(blob ?? file), "image/png"));
}
