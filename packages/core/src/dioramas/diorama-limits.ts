const mebibyte = 1024 * 1024;

export const dioramaLimits = {
  maxFiles: 200,
  maxFileBytes: 5 * mebibyte,
  maxVersionBytes: 10 * mebibyte,
  maxDraftBytes: 100 * mebibyte,
};

const maxUploadedThumbnailBytes = 350 * 1024;

export const uploadedThumbnailLimits = {
  width: 1200,
  height: 630,
  maxBytes: maxUploadedThumbnailBytes,
  maxBase64Length: Math.ceil(maxUploadedThumbnailBytes / 3) * 4,
};

export const pageDetailCharacterLimits = { titleLength: 200, descriptionLength: 500 };
