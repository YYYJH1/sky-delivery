interface PictureInPictureHost {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

function hostOf() {
  return (window as Window & { documentPictureInPicture?: PictureInPictureHost }).documentPictureInPicture;
}

export function supportsMiniWindow(): boolean {
  return typeof hostOf()?.requestWindow === 'function';
}

export interface MiniWindow {
  readonly window: Window;
  draw(source: HTMLCanvasElement): void;
}

export async function openMiniWindow(title: string, onClose: () => void): Promise<MiniWindow> {
  const host = hostOf();
  if (host === undefined) throw new Error('document picture-in-picture is unavailable');
  const popup = await host.requestWindow({ width: 480, height: 270 });
  const doc = popup.document;
  doc.title = title;
  doc.body.style.margin = '0';
  doc.body.style.overflow = 'hidden';
  const canvas = doc.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100vw';
  canvas.style.height = '100vh';
  canvas.style.objectFit = 'contain';
  canvas.setAttribute('aria-label', title);
  doc.body.append(canvas);
  popup.addEventListener('pagehide', onClose, { once: true });
  const ctx = canvas.getContext('2d');
  return {
    window: popup,
    draw(source) {
      if (ctx === null || popup.closed || source.width === 0 || source.height === 0) return;
      const pixelRatio = popup.devicePixelRatio;
      const width = Math.max(1, Math.round(popup.innerWidth * pixelRatio));
      const height = Math.max(1, Math.round(width * source.height / source.width));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.drawImage(source, 0, 0, width, height);
    },
  };
}
