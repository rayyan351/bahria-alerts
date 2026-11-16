"use client";

import { useEffect, useRef } from "react";
import styles from "./Chowkidar.module.css";

/*
 * The watchman. Drawn in ballpoint with a red misprint offset behind him (like a riso print).
 * Eyes follow the pointer on devices that have one; he blinks; `whistling` raises the whistle.
 * At night he carries a lantern. Purely decorative: the page says everything he says in text.
 */

const BODY = "M60 170 Q62 141 110 139 Q158 141 160 170 L168 230 Q169 243 156 243 L64 243 Q51 243 52 230 Z";
const HEAD = "M110 52 C139 52 156 72 156 99 C156 127 136 142 110 142 C84 142 64 127 64 99 C64 72 81 52 110 52 Z";
const CAP = "M64 84 C64 52 84 34 110 34 C136 34 156 52 156 84 Z";
const VISOR = "M58 84 Q110 70 162 84 Q166 94 156 96 Q110 86 64 96 Q54 94 58 84 Z";
const MUSTACHE = "M110 118 C102 109 86 109 76 120 C82 125 90 127 98 125 C104 124 107 122 110 121 C113 122 116 124 122 125 C130 127 138 125 144 120 C134 109 118 109 110 118 Z";
const ARM_L = "M66 156 C52 170 46 190 46 212";
const ARM_R = "M154 156 C168 170 174 190 174 212";

export function Chowkidar({
  night = false,
  whistling = false,
  eyesClosed = false,
  className,
}: {
  night?: boolean;
  whistling?: boolean;
  /** "I'm not looking": shut while a password is typed. */
  eyesClosed?: boolean;
  className?: string | undefined;
}) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    if (!window.matchMedia("(pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = svg.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.38);
        const d = Math.hypot(dx, dy) || 1;
        const pull = Math.min(1, d / 260);
        svg.style.setProperty("--look-x", `${((dx / d) * 3.2 * pull).toFixed(2)}px`);
        svg.style.setProperty("--look-y", `${((dy / d) * 2.6 * pull).toFixed(2)}px`);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <svg
      ref={ref}
      viewBox="0 0 220 260"
      className={[styles.root, whistling ? styles.whistling : "", night ? styles.night : "", eyesClosed ? styles.closed : "", className].filter(Boolean).join(" ")}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="ck-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffd27a" stopOpacity="0.85" />
          <stop offset="45%" stopColor="#ffb43d" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#ffb43d" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="110" cy="249" rx="64" ry="7" className={styles.shadow} />

      {night && <circle cx="40" cy="214" r="74" fill="url(#ck-glow)" className={styles.glow} />}

      {/* Red misprint offset */}
      <g className={styles.misprint} transform="translate(5 4)">
        <path d={BODY} />
        <path d={HEAD} />
        <path d={CAP} />
      </g>

      {/* Arms behind the body */}
      <g className={styles.arms}>
        <path d={ARM_L} className={styles.sleeveOutline} />
        <path d={ARM_R} className={styles.sleeveOutline} />
        <path d={ARM_L} className={styles.sleeve} />
        <path d={ARM_R} className={styles.sleeve} />
        <circle cx="46" cy="216" r="9" className={styles.skin} />
        <circle cx="174" cy="216" r="9" className={styles.skin} />
      </g>

      {/* Uniform */}
      <path d={BODY} className={styles.uniform} />
      <path d="M110 142 L110 243" className={styles.seam} />
      <rect x="74" y="166" width="22" height="18" rx="3" className={styles.pocket} />
      <rect x="124" y="166" width="22" height="18" rx="3" className={styles.pocket} />
      <rect x="54" y="204" width="112" height="11" rx="2" className={styles.belt} />
      <rect x="103" y="202" width="14" height="15" rx="2" className={styles.buckle} />

      {/* Lanyard and whistle */}
      <path d="M90 136 Q100 168 112 172 Q120 168 130 136" className={styles.lanyard} />
      <g className={styles.whistle}>
        <rect x="104" y="168" width="22" height="11" rx="5.5" className={styles.metal} />
        <circle cx="122" cy="173.5" r="3" className={styles.metalHole} />
      </g>

      {/* Head */}
      <circle cx="64" cy="102" r="8" className={styles.skin} />
      <circle cx="156" cy="102" r="8" className={styles.skin} />
      <path d={HEAD} className={styles.skin} />
      <circle cx="84" cy="114" r="7" className={styles.blush} />
      <circle cx="136" cy="114" r="7" className={styles.blush} />

      <g className={styles.eyes}>
        <g className={styles.blink}>
          <ellipse cx="94" cy="100" rx="4.4" ry="6" className={styles.pupil} />
          <ellipse cx="126" cy="100" rx="4.4" ry="6" className={styles.pupil} />
        </g>
      </g>
      <g className={styles.shut}>
        <path d="M88 101 Q94 106 100 101" />
        <path d="M120 101 Q126 106 132 101" />
      </g>
      <path d="M86 86 Q94 82 101 85" className={styles.brow} />
      <path d="M119 85 Q126 82 134 86" className={styles.brow} />
      <path d="M108 104 Q105 112 111 113" className={styles.nose} />
      <path d={MUSTACHE} className={styles.mustache} />
      <path d="M102 131 Q110 135 118 131" className={styles.mouth} />

      {/* Cap */}
      <path d={CAP} className={styles.cap} />
      <path d={VISOR} className={styles.visor} />
      <circle cx="110" cy="62" r="8" className={styles.badge} />
      <path d="M110 56.5 L111.7 60.4 L115.8 60.6 L112.6 63.2 L113.7 67.2 L110 64.9 L106.3 67.2 L107.4 63.2 L104.2 60.6 L108.3 60.4 Z" className={styles.star} />

      {/* Whistle sound */}
      <g className={styles.sound}>
        <path d="M168 104 q10 -6 18 -2" />
        <path d="M170 116 q12 0 20 6" />
        <path d="M166 92 q6 -10 14 -12" />
      </g>

      {/* Lantern, after dark */}
      {night && (
        <g className={styles.lantern}>
          <path d="M40 200 Q40 192 46 192 Q52 192 52 200" className={styles.handle} transform="translate(-6 0)" />
          <rect x="30" y="200" width="20" height="28" rx="4" className={styles.cage} />
          <rect x="35" y="205" width="10" height="18" rx="3" className={styles.flame} />
          <rect x="28" y="226" width="24" height="5" rx="2" className={styles.cageBase} />
        </g>
      )}
    </svg>
  );
}
