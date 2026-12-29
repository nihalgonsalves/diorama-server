import { uploadedThumbnailLimits } from "@diorama-server/core/dioramas/diorama-limits";

const { width: maxWidth, height: maxHeight, maxBytes } = uploadedThumbnailLimits;

export const jpegUrlPrefix = "data:image/jpeg;base64,";

const qualities = [0.85, 0.7, 0.5];

export const thumbnailFromFile = async (file: File) => {
  const image = new Image();
  // The app's policy allows data: images, but not blob: ones.
  image.src = `data:${file.type};base64,${(await file.bytes()).toBase64()}`;
  await image.decode();

  const fit = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const scale = file.type === "image/svg+xml" ? fit : Math.min(1, fit);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser has no 2D canvas");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  for (const quality of qualities) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (!url.startsWith(jpegUrlPrefix)) break;
    const jpeg = url.slice(jpegUrlPrefix.length);
    if (jpeg.length <= uploadedThumbnailLimits.maxBase64Length) return jpeg;
  }
  throw new Error(`The image couldn't be made smaller than ${maxBytes} bytes`);
};
