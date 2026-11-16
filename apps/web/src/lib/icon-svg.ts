/*
 * The app icon: the watchman's face on the exercise copy (ruled lines, red margin line).
 * Same shapes as components/Chowkidar.tsx. `maskable` shrinks him into Android's safe zone.
 */

const HEAD = "M110 52 C139 52 156 72 156 99 C156 127 136 142 110 142 C84 142 64 127 64 99 C64 72 81 52 110 52 Z";
const CAP = "M64 84 C64 52 84 34 110 34 C136 34 156 52 156 84 Z";
const VISOR = "M58 84 Q110 70 162 84 Q166 94 156 96 Q110 86 64 96 Q54 94 58 84 Z";
const MUSTACHE = "M110 118 C102 109 86 109 76 120 C82 125 90 127 98 125 C104 124 107 122 110 121 C113 122 116 124 122 125 C130 127 138 125 144 120 C134 109 118 109 110 118 Z";
const STAR = "M110 56.5 L111.7 60.4 L115.8 60.6 L112.6 63.2 L113.7 67.2 L110 64.9 L106.3 67.2 L107.4 63.2 L104.2 60.6 L108.3 60.4 Z";

export function iconSvg({ maskable = false }: { maskable?: boolean } = {}): string {
  const scale = maskable ? 1.05 : 1.38;
  // Centre the head (x 56..164, y 34..142) in the 220 x 220 square.
  const tx = 110 - 110 * scale;
  const ty = 112 - 88 * scale;
  const rules = Array.from({ length: 9 }, (_, i) => `<path d="M0 ${24 + i * 24} H220" stroke="#cbd8f0" stroke-width="2"/>`).join("");
  const ink = 'stroke="#1a2a6c" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220" width="220" height="220">
<rect width="220" height="220" fill="#f4f6fb"/>
${rules}
<path d="M30 0 V220" stroke="#e5483b" stroke-width="3" opacity="0.85"/>
<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale})">
  <g transform="translate(5 4)" fill="#e5483b"><path d="${HEAD}"/><path d="${CAP}"/></g>
  <circle cx="64" cy="102" r="8" fill="#f2c49b" ${ink}/>
  <circle cx="156" cy="102" r="8" fill="#f2c49b" ${ink}/>
  <path d="${HEAD}" fill="#f2c49b" ${ink}/>
  <circle cx="84" cy="114" r="7" fill="#f08f7e" opacity="0.45"/>
  <circle cx="136" cy="114" r="7" fill="#f08f7e" opacity="0.45"/>
  <ellipse cx="94" cy="100" rx="4.4" ry="6" fill="#1a2a6c"/>
  <ellipse cx="126" cy="100" rx="4.4" ry="6" fill="#1a2a6c"/>
  <path d="M108 104 Q105 112 111 113" fill="none" ${ink}/>
  <path d="${MUSTACHE}" fill="#1a2a6c" stroke="#1a2a6c" stroke-width="2"/>
  <path d="${CAP}" fill="#1a2a6c" ${ink}/>
  <path d="${VISOR}" fill="#0f1b4f" ${ink}/>
  <circle cx="110" cy="62" r="8" fill="#ffe14d" ${ink}/>
  <path d="${STAR}" fill="#e5483b"/>
</g>
</svg>`;
}

export const iconDataUri = (opts?: { maskable?: boolean }) => `data:image/svg+xml;base64,${Buffer.from(iconSvg(opts)).toString("base64")}`;
