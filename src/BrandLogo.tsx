import { useId } from 'react';

/**
 * Folded ribbon "1" icon mark from the 1Life brand logo.
 */
export function BrandMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 112 112"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-stem`} x1="48" y1="16" x2="90" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4816F4" />
          <stop offset="55%" stopColor="#6B21FA" />
          <stop offset="100%" stopColor="#BD4AFF" />
        </linearGradient>
        <linearGradient id={`${uid}-fold`} x1="56" y1="28" x2="50" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2A05D6" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#4B14F2" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-arm`} x1="12" y1="54" x2="86" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DA72FF" />
          <stop offset="55%" stopColor="#9A36FF" />
          <stop offset="100%" stopColor="#631DF7" />
        </linearGradient>
        <linearGradient id={`${uid}-hi`} x1="46" y1="104" x2="90" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CE5EFF" />
          <stop offset="100%" stopColor="#872BFF" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${uid}-clip`}>
          <path d="M48 22 C48 14 55 8 63 8 L76 8 C84 8 90 14 90 22 L90 83 C90 89 86 95 81 98 L62 108 C54 112 48 107 48 99 Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${uid}-clip)`}>
        <rect x="44" y="6" width="52" height="108" fill={`url(#${uid}-stem)`} />
        <path d="M44 50 L94 23 L94 62 L44 89 Z" fill={`url(#${uid}-fold)`} />
        <path d="M44 86 L94 56 L94 114 L44 114 Z" fill={`url(#${uid}-hi)`} />
      </g>
      <path
        d="M12 41 C6 45 4 53 8 60 C12 67 21 69 27 65 L79 34 C87 29 91 21 86 14 C82 7 73 5 65 10 Z"
        fill={`url(#${uid}-arm)`}
      />
    </svg>
  );
}

/**
 * Full horizontal 1Life logo: folded purple ribbon "1" + dark rounded "1Life" wordmark + twin purple sprout leaves.
 */
export function BrandLogo({ height = 34, className = '' }: { height?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const width = Math.round((height * 310) / 104);
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 310 104"
      fill="none"
      className={className}
      role="img"
      aria-label="1Life"
    >
      <defs>
        <linearGradient id={`${uid}-stem`} x1="40" y1="16" x2="76" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4816F4" />
          <stop offset="55%" stopColor="#6B21FA" />
          <stop offset="100%" stopColor="#BD4AFF" />
        </linearGradient>
        <linearGradient id={`${uid}-fold`} x1="48" y1="26" x2="42" y2="68" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2A05D6" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#4B14F2" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-arm`} x1="8" y1="50" x2="72" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DA72FF" />
          <stop offset="55%" stopColor="#9A36FF" />
          <stop offset="100%" stopColor="#631DF7" />
        </linearGradient>
        <linearGradient id={`${uid}-hi`} x1="38" y1="94" x2="76" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CE5EFF" />
          <stop offset="100%" stopColor="#872BFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-leafL`} x1="184" y1="12" x2="205" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E07BFF" />
          <stop offset="100%" stopColor="#7E29FA" />
        </linearGradient>
        <linearGradient id={`${uid}-leafR`} x1="234" y1="4" x2="204" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C44EFF" />
          <stop offset="55%" stopColor="#7223FA" />
          <stop offset="100%" stopColor="#4814EC" />
        </linearGradient>
        <clipPath id={`${uid}-clip`}>
          <path d="M36 22 C36 14 42 8 50 8 L61 8 C68 8 74 14 74 22 L74 75 C74 81 70 86 66 89 L49 98 C42 102 36 97 36 89 Z" />
        </clipPath>
      </defs>

      {/* Left folded ribbon "1" mark */}
      <g clipPath={`url(#${uid}-clip)`}>
        <rect x="33" y="6" width="44" height="96" fill={`url(#${uid}-stem)`} />
        <path d="M33 46 L77 22 L77 56 L33 80 Z" fill={`url(#${uid}-fold)`} />
        <path d="M33 78 L77 51 L77 104 L33 104 Z" fill={`url(#${uid}-hi)`} />
      </g>
      <path
        d="M8 38 C3 41 1 48 5 54 C9 60 16 61 22 58 L65 32 C72 28 75 20 71 14 C67 8 59 6 52 10 Z"
        fill={`url(#${uid}-arm)`}
      />

      {/* Rounded "1" */}
      <path
        d="M95 25 C102 25 107 22 110 18 L119 18 C123 18 126 21 126 25 L126 78 C126 81 123 84 119 84 L112 84 C109 84 106 81 106 78 L106 37 C103 38 99 38 95 37 C91 36 90 33 91 29 C92 26 93 25 95 25 Z"
        fill="var(--brand-wordmark, #0D0A24)"
      />

      {/* Rounded "L" */}
      <path
        d="M140 18 L149 18 C153 18 156 21 156 25 L156 68 L178 68 C182 68 185 71 185 75 L185 78 C185 81 182 84 178 84 L141 84 C137 84 134 81 134 77 L134 25 C134 21 137 18 140 18 Z"
        fill="var(--brand-wordmark, #0D0A24)"
      />

      {/* Rounded "i" stem */}
      <rect x="195" y="34" width="18" height="50" rx="6" fill="var(--brand-wordmark, #0D0A24)" />

      {/* Twin purple sprout leaves replacing dot of "i" */}
      <path
        d="M204 33 C196 31 187 24 187 12 C199 13 205 21 204 33 Z"
        fill={`url(#${uid}-leafL)`}
      />
      <path
        d="M205 33 C203 19 214 6 234 4 C232 21 221 31 205 33 Z"
        fill={`url(#${uid}-leafR)`}
      />

      {/* Rounded "f" */}
      <path
        d="M242 15 C246 15 249 18 249 22 C249 26 246 29 242 29 C239 29 238 30 238 34 L238 36 L244 36 C248 36 250 38 250 42 C250 45 248 48 244 48 L238 48 L238 78 C238 81 235 84 231 84 L227 84 C223 84 220 81 220 78 L220 34 C220 22 228 15 242 15 Z"
        fill="var(--brand-wordmark, #0D0A24)"
      />

      {/* Rounded "e" */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M276 34 C293 34 303 44 303 58 C303 62 300 65 296 65 L267 65 C269 70 274 72 280 72 C285 72 289 70 293 69 C297 68 301 70 301 74 C301 78 298 81 294 82 C289 84 284 85 278 85 C259 85 249 74 249 59 C249 44 260 34 276 34 Z M267 54 L286 54 C285 48 282 45 277 45 C271 45 268 48 267 54 Z"
        fill="var(--brand-wordmark, #0D0A24)"
      />
    </svg>
  );
}
