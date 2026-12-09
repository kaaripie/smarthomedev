import { expect } from '@playwright/test';

export async function settledDrawer(page) {
  const dialog = page.getByRole('region', { name: /^Квартира / });
  await expect(dialog).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect
    .poll(
      async () =>
        dialog.evaluate((node) => {
          let opacity = 1;
          let moving = false;
          for (let element = node; element; element = element.parentElement) {
            opacity *= Number(getComputedStyle(element).opacity);
            moving ||= element
              .getAnimations()
              .some((animation) => animation.pending || animation.playState === 'running');
          }
          return { opacity, moving };
        }),
      { message: 'Drawer must finish opening and become opaque before capture' },
    )
    .toEqual({ opacity: 1, moving: false });
  return dialog;
}

export async function expectDrawerBounds(dialog) {
  await expect
    .poll(
      async () =>
        dialog.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.left >= -1 && rect.right <= window.innerWidth + 1;
        }),
      { message: 'Both horizontal drawer edges must fit inside the viewport' },
    )
    .toBe(true);
  const close = dialog.getByRole('button', { name: 'Вернуться в реестр', exact: true });
  await expect(close).toBeVisible();
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect
    .poll(
      async () =>
        close.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.top >= 0 &&
            rect.right <= window.innerWidth &&
            rect.bottom <= window.innerHeight
          );
        }),
      { message: 'The entire close button must fit inside the viewport' },
    )
    .toBe(true);
}
