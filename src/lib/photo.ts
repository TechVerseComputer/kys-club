// Shrinks a phone photo (often 3–8 MB) to a ~40–80 KB square-ish image before upload.
export async function compressPhoto(file: File, max = 640): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo (JPG or PNG).');
  if (file.size > 15 * 1024 * 1024) throw new Error('That photo is too large (max 15 MB).');
  const bmp = await createImageBitmap(file); // applies the phone's rotation (EXIF) in modern browsers
  if (Math.min(bmp.width, bmp.height) < 200) throw new Error('Photo is too small — please use a clearer one.');
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = (type: string) => new Promise<Blob | null>((r) => c.toBlob(r, type, 0.82));
  // Older Safari can't encode WebP and silently returns PNG — fall back to JPEG then.
  const webp = await blob('image/webp');
  const out = webp?.type === 'image/webp' ? webp : await blob('image/jpeg');
  if (!out) throw new Error('Could not process that photo — try another one.');
  return out;
}
