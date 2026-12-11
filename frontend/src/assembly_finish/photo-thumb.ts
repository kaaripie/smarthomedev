/** Уменьшенная копия 360 px (packPhotoThumb): уходит на сервер вместе с оригиналом. */
export function makeThumb(file: Blob, doc = document) {
  return new Promise<Blob | null>((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (blob: Blob | null) => {
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    img.onload = () => {
      const k = Math.min(1, 360 / Math.max(img.width, img.height));
      const c = doc.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      // 2D-контекст у нового canvas есть всегда (тот же допуск, что в JS-версии).
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((blob) => done(blob), 'image/jpeg', 0.6);
    };
    // Не изображение для браузера: миниатюры нет, сервер сам отклонит или примет оригинал.
    img.onerror = () => done(null);
    img.src = url;
  });
}
