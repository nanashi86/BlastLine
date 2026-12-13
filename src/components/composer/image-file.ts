import { extractRtfImages } from "@/lib/word-paste";

/** Outlook ignores max-width, so every image carries an explicit width of at most the email's. */
export const MAX_IMAGE_WIDTH = 640;

export interface PickedImage {
  src: string;
  width: number;
}

const LOCAL_SOURCE = /^(file:|blob:|cid:)/i;

/** Stores an image on the server and returns its permanent address. */
export async function uploadImage(image: Blob) {
  const response = await fetch("/api/assets", { method: "POST", headers: { "Content-Type": image.type }, body: image });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "The image did not upload.");
  return (data as { url: string }).url;
}

const measure = (src: string) =>
  new Promise<PickedImage>((resolve) => {
    const image = new window.Image();
    image.onload = () => resolve({ src, width: Math.min(image.naturalWidth || MAX_IMAGE_WIDTH, MAX_IMAGE_WIDTH) });
    image.onerror = () => resolve({ src, width: MAX_IMAGE_WIDTH });
    image.src = src;
  });

export const readImageFile = async (file: Blob) => measure(await uploadImage(file));

const dataUrlToBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

/** Moves any embedded images in pasted HTML to hosted addresses, which keeps drafts small. */
export async function hostEmbeddedImages(html: string) {
  const sources = [...new Set([...html.matchAll(/src="(data:image\/(?:png|jpe?g|gif|webp);base64,[^"]+)"/gi)].map((match) => match[1]))];
  let output = html;
  for (const source of sources) {
    try {
      output = output.replaceAll(source, await uploadImage(await dataUrlToBlob(source)));
    } catch {
      // The server hosts anything left embedded when the email is sent.
    }
  }
  return output;
}

/** Finds an image in anything dropped or pasted: a file, a picture from Word, or a web image. */
export async function imageFromTransfer(transfer: DataTransfer): Promise<PickedImage | null> {
  const file = Array.from(transfer.files).find((item) => item.type.startsWith("image/"));
  if (file) return readImageFile(file);

  const html = transfer.getData("text/html");
  const source = html ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.getAttribute("src") : null;
  if (source?.startsWith("data:image/")) return readImageFile(await dataUrlToBlob(source));
  if (source && !LOCAL_SOURCE.test(source)) return measure(source);

  const rtf = transfer.getData("text/rtf");
  const recovered = rtf ? extractRtfImages(rtf).find(Boolean) : null;
  if (recovered) return readImageFile(await dataUrlToBlob(recovered));

  const url = (transfer.getData("text/uri-list") || transfer.getData("text/plain")).trim();
  return /^https?:\/\/\S+\.(png|jpe?g|gif|webp)(\?\S*)?$/i.test(url) ? measure(url) : null;
}
