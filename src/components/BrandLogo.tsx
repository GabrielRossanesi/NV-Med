import brand from '@/lib/brand.json';

type Theme = 'auto' | 'light' | 'dark' | 'mono-white' | 'mono-dark';
type Variant = 'horizontal' | 'vertical' | 'monogram' | 'wordmark';

export function BrandLogo({
  variant = 'horizontal', theme = 'auto', size, className = '', label = brand.name,
}: { variant?: Variant; theme?: Theme; size?: number; className?: string; label?: string }) {
  const { monogram, wordmark } = brand;
  const markOnly = variant === 'monogram';
  const wordOnly = variant === 'wordmark';
  const vertical = variant === 'vertical';
  const width = markOnly ? monogram.width : wordOnly ? wordmark.width
    : vertical ? Math.max(monogram.width, wordmark.width) : 112 + wordmark.width;
  const height = wordOnly ? wordmark.height : vertical ? monogram.height + 10 + wordmark.height : monogram.height;
  const displayWidth = size ?? (markOnly ? 32 : 132);
  const ink = theme === 'auto' ? 'var(--nv-brand-ink)' : theme === 'dark' || theme === 'mono-white' ? brand.white : brand.navy;
  const accent = theme === 'auto' ? `var(--nv-brand-accent, ${brand.color})`
    : theme.startsWith('mono') ? ink : brand.color;
  const wordX = wordOnly ? 0 : vertical ? (width - wordmark.width) / 2 : 112;
  const wordY = wordOnly ? 0 : vertical ? monogram.height + 10 : (height - wordmark.height) / 2;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={displayWidth}
      height={Math.round(displayWidth * height / width)} className={className}
      role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={!label || undefined} focusable="false">
      {!wordOnly && <g transform={vertical ? `translate(${(width - monogram.width) / 2} 0)` : undefined}>
        <path d={monogram.leading} fill={ink} />
        <path d={monogram.accent} fill={accent} />
      </g>}
      {!markOnly && <path transform={`translate(${wordX} ${wordY})`} d={wordmark.path} fill={ink} fillRule="evenodd" />}
    </svg>
  );
}
