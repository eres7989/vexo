import type { Palette } from '../types/media';

const FALLBACK_PALETTES: Palette[] = [
  { primary: '#8e1b1b', secondary: '#1c2b59', accent: '#ef4444', isLight: false },
  { primary: '#3d3324', secondary: '#1d1b18', accent: '#d6c29f', isLight: false },
  { primary: '#1e3a5f', secondary: '#2c1747', accent: '#38bdf8', isLight: false },
  { primary: '#1f3b2c', secondary: '#14191e', accent: '#34d399', isLight: false },
  { primary: '#4b1f3b', secondary: '#181826', accent: '#f472b6', isLight: false },
];

export function hashPalette(seed: string): Palette {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTES[h % FALLBACK_PALETTES.length];
}

export async function extractPaletteFromImage(imageUrl: string, seed = 'default'): Promise<Palette> {
  if (!imageUrl) return hashPalette(seed);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const proxied = imageUrl.startsWith('http') && !imageUrl.startsWith(window.location.origin)
      ? `/api/proxy-image?url=${encodeURIComponent(imageUrl)}`
      : imageUrl;

    const timer = setTimeout(() => resolve(hashPalette(seed)), 2500);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(hashPalette(seed));
        canvas.width = 24;
        canvas.height = 24;
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        let r1 = 0, g1 = 0, b1 = 0, c1 = 0;
        let r2 = 0, g2 = 0, b2 = 0, c2 = 0;
        let bright = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          bright += lum;
          const idx = i / 4;
          if (idx < (24 * 24) / 2) {
            r1 += r; g1 += g; b1 += b; c1++;
          } else {
            r2 += r; g2 += g; b2 += b; c2++;
          }
        }

        const avgR1 = Math.round(r1 / Math.max(1, c1));
        const avgG1 = Math.round(g1 / Math.max(1, c1));
        const avgB1 = Math.round(b1 / Math.max(1, c1));

        const avgR2 = Math.round(r2 / Math.max(1, c2));
        const avgG2 = Math.round(g2 / Math.max(1, c2));
        const avgB2 = Math.round(b2 / Math.max(1, c2));

        const avgLum = bright / (24 * 24);
        const boost = (v: number) => Math.min(255, Math.max(24, Math.round(v * 0.92)));

        resolve({
          primary: `rgb(${boost(avgR1)}, ${boost(avgG1)}, ${boost(avgB1)})`,
          secondary: `rgb(${boost(avgR2 * 0.7)}, ${boost(avgG2 * 0.7)}, ${boost(avgB2 * 0.7)})`,
          accent: `rgb(${Math.min(255, avgR1 + 55)}, ${Math.min(255, avgG1 + 55)}, ${Math.min(255, avgB1 + 55)})`,
          isLight: avgLum > 175,
        });
      } catch {
        resolve(hashPalette(seed));
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      resolve(hashPalette(seed));
    };

    img.src = proxied;
  });
}
