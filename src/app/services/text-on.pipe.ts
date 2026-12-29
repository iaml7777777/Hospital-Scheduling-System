import { Pipe, PipeTransform } from '@angular/core';

const DARK = '#0f172a';
const LIGHT = '#ffffff';

/** 相對亮度（WCAG 2.x 公式），輸入 #rgb 或 #rrggbb；無法辨識時回傳 null */
function luminance(color: string): number | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color.trim());
  const hex = short ? short.slice(1).map((c) => c + c).join('') : color.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 兩色的對比值（1～21） */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a) ?? 0, luminance(b) ?? 0];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** 班別顏色可由單位自訂，因此依底色挑選較清楚的深色字或白字 */
export function readableTextColor(background: string): string {
  if (luminance(background) === null) return LIGHT;
  return contrast(background, DARK) > contrast(background, LIGHT) ? DARK : LIGHT;
}

@Pipe({ name: 'textOn', standalone: true })
export class TextOnPipe implements PipeTransform {
  transform(background: string): string {
    return readableTextColor(background);
  }
}
