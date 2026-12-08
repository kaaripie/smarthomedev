/** Уменьшенная копия 360 px (packPhotoThumb): уходит на сервер вместе с оригиналом. */
export function makeThumb(file, doc = document) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (blob) => {
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    img.onload = () => {
      const k = Math.min(1, 360 / Math.max(img.width, img.height));
      const c = doc.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((blob) => done(blob), 'image/jpeg', 0.6);
    };
    // Не изображение для браузера: миниатюры нет, сервер сам отклонит или примет оригинал.
    img.onerror = () => done(null);
    img.src = url;
  });
}
