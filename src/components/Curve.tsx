import { useState } from 'react';
import { money } from '@/lib/journal';

export function Curve({ points }: { points: [string, number][] }) {
  const [index, select] = useState<number | null>(null);
  const vals = points.map((p) => p[1]),
    hi = Math.max(0, ...vals),
    lo = Math.min(0, ...vals);
  const x = (i: number) => 4 + (312 * i) / (vals.length - 1);
  const y = (n: number) => (hi === lo ? 48 : 88 - ((n - lo) * 80) / (hi - lo));
  const path = vals
    .map((n, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(n))
    .join(' ');
  const focus =
    index === null ? vals.length - 1 : Math.min(vals.length - 1, index);
  function track(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    select(
      Math.round(
        Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) *
          (vals.length - 1),
      ),
    );
  }
  return (
    <div
      className="curve"
      onPointerDown={track}
      onPointerMove={(e) => {
        if (e.buttons) track(e);
      }}
      onPointerLeave={() => select(null)}
      onPointerCancel={() => select(null)}
    >
      <svg
        viewBox="0 0 320 96"
        preserveAspectRatio="none"
        role="img"
        aria-label="累计已实现盈亏"
      >
        <defs>
          <clipPath id="positive">
            <rect width="320" height={y(0)} />
          </clipPath>
          <clipPath id="negative">
            <rect y={y(0)} width="320" height="96" />
          </clipPath>
        </defs>
        {[8, 48, 88].map((n) => (
          <path
            key={n}
            d={'M0 ' + n + 'h320'}
            stroke="var(--curve-grid, var(--border))"
            strokeDasharray="3 4"
          />
        ))}
        <path d={'M0 ' + y(0) + 'h320'} stroke="var(--curve-axis, #a3aebd)" />
        {['positive', 'negative'].map((k, i) => (
          <g
            key={k}
            clipPath={'url(#' + k + ')'}
            color={
              i
                ? 'var(--curve-loss, var(--destructive))'
                : 'var(--curve-gain, var(--success))'
            }
          >
            <path
              d={path + 'L316 ' + y(0) + 'L4 ' + y(0) + 'Z'}
              fill="currentColor"
              opacity="var(--curve-fill-opacity, .10)"
            />
            <path
              d={path}
              stroke="currentColor"
              fill="none"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          </g>
        ))}
        {index !== null && (
          <path
            d={'M' + x(focus) + ' 0v96'}
            stroke="var(--curve-cursor, #8794a8)"
            strokeDasharray="3 3"
          />
        )}
        <circle
          cx={x(focus)}
          cy={y(vals[focus])}
          r="3.5"
          stroke="var(--curve-dot-outline, white)"
          fill={
            vals[focus] < 0
              ? 'var(--curve-loss, var(--destructive))'
              : 'var(--curve-gain, var(--success))'
          }
        />
      </svg>
      <div className="line">
        <small>{points[0][0]}</small>
        <small>
          {index === null
            ? '累计盈亏'
            : points[focus][0] + '  ' + money(vals[focus])}
        </small>
        <small>{points[points.length - 1][0]}</small>
      </div>
    </div>
  );
}
