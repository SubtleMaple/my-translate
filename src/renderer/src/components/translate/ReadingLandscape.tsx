/** 阅读示例的页边插画，颜色随主题变化。 */
export function ReadingLandscape() {
  return <svg viewBox="0 0 228 100" className="reading-landscape w-36 shrink-0 text-primary sm:w-44" aria-hidden="true" fill="none">
    <circle cx="151" cy="34" r="22" fill="hsl(var(--learning-warm))" opacity=".38" />
    <path d="M8 74q42-40 72-22t53-2q20-11 43 0t41 19v7H8Z" fill="currentColor" opacity=".12" />
    <path d="M21 76q33-21 59-16t46 5q27 1 41-10t30-8l21 24v5Z" fill="currentColor" opacity=".18" />
    <path d="M15 75q14-10 43-12t42 9q-18-3-32 3H15Zm128-3q15-5 28-11t27-5l23 20h-44Z" fill="currentColor" opacity=".5" />
    <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6">
      <path d="M8 77h73m10 0h121m-97 5h37M53 84h22m18 3h31m18 3h31M81 93h25" opacity=".55" />
      <path d="M87 27q6-2 10 3 3-6 10-6m2-9q5-1 8 3 2-5 8-5" />
      <path d="M183 66V29m-7 17 7-15 8 15-5-2 8 13-8-4 8 11-11-5-12 5 8-11-8 4 9-14Zm-17 21V44m-5 10 5-10 6 10-4-1 6 9-8-3-8 3 6-9Z" />
    </g>
    <path d="M50 70V32h-4l8-9 9 9h-4v38Z" fill="hsl(var(--card))" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
    <path d="M48 32h13v4H48zM50 44l10-4v6l-10 4zm0 13 10-4v6l-10 4z" fill="currentColor" />
    <path d="M44 35h20M55 23v-4M53 30h4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6"/>
    <path d="M14 77q34-17 67-5l20 5H14Z" fill="currentColor"/>
  </svg>
}
