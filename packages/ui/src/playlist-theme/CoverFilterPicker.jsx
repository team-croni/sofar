import React, { useId } from 'react';
import { COVER_FILTER_PRESETS, COVER_FILTER_RANGES, coverShadeSide, normalizeCoverFilter, writeCoverFilter } from './coverFilter.js';
import { CoverFilterLayer, CoverLabel } from './CoverLabel.jsx';
import './CoverFilterPicker.css';

const EMPTY = { light: 0, warm: 0, shade: 0 };

const SLIDERS = [
  { key: 'light', label: '밝기', low: '어둡게', high: '밝게' },
  { key: 'warm', label: '색온도', low: '차갑게', high: '따뜻하게' },
  { key: 'shade', label: '글자 뒤 그늘', low: '없음', high: '진하게' },
];

/** 0에서 지금 값까지만 채운다 */
function trackStyle({ min, max }, value, disabled) {
  const at = (v) => ((v - min) / (max - min)) * 100;
  const [from, to] = [at(Math.min(0, value)), at(Math.max(0, value))];
  const fill = disabled ? 'rgba(255, 255, 255, 0.22)' : 'var(--primary-warm)';
  const rest = 'rgba(255, 255, 255, 0.08)';
  return { background: `linear-gradient(to right, ${rest} ${from}%, ${fill} ${from}%, ${fill} ${to}%, ${rest} ${to}%)` };
}

/**
 * 커버 사진 필터 고르기: 미리 만든 느낌 5가지 + 밝기 · 색온도 · 글자 뒤 그늘 조절. 웹 앱 편집 모달과 관리자 편집 화면이 함께 쓴다.
 * - imageSrc: 해시를 뗀 커버 이미지 주소. 없으면 고를 수 없게 막는다
 * - label: 커버 문구. 그늘이 드리울 자리가 문구 모양에 따라 달라진다
 * - value: { light, warm, shade } | null
 */
export default function CoverFilterPicker({ imageSrc, label = null, value, onChange, disabled = false }) {
  const id = useId();
  const src = (imageSrc || '').trim();
  const locked = disabled || !src;
  const current = { ...EMPTY, ...value };
  const chosen = writeCoverFilter(value);
  const canShade = Boolean(coverShadeSide(label));

  return (
    <div className="cover-filter-picker">
      <div className="cover-filter-presets" role="radiogroup" aria-label="커버 필터">
        {COVER_FILTER_PRESETS.map((preset) => {
          const active = writeCoverFilter(preset.filter) === chosen;
          return (
            <button
              key={preset.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`cover-label-option ${active ? 'active' : ''}`}
              disabled={locked}
              onClick={() => onChange(preset.filter)}
            >
              <span className="cover-label-option__thumb">
                {src && <img src={src} alt="" draggable={false} />}
                <span className="cover-label-host">
                  <CoverFilterLayer filter={preset.filter} label={label} />
                  <CoverLabel label={label} src={src} filter={preset.filter} />
                </span>
              </span>
              <span className="cover-label-option__name">{preset.label}</span>
            </button>
          );
        })}
      </div>

      {SLIDERS.map(({ key, label: name, low, high }) => {
        const range = COVER_FILTER_RANGES[key];
        const off = locked || (key === 'shade' && !canShade);
        return (
          <div key={key} className={`cover-filter-slider ${off ? 'is-disabled' : ''}`}>
            <label htmlFor={`${id}-${key}`}>{name}</label>
            <input
              id={`${id}-${key}`}
              type="range"
              className="pe-range"
              min={range.min}
              max={range.max}
              step="2"
              value={current[key]}
              disabled={off}
              aria-valuetext={current[key] === 0 ? '원본' : `${current[key] < 0 ? low : high} ${Math.abs(current[key])}`}
              style={trackStyle(range, current[key], off)}
              onChange={(e) => onChange(normalizeCoverFilter({ ...current, [key]: Number(e.target.value) }))}
            />
            <span className="cover-filter-slider__value">{current[key] > 0 && key !== 'shade' ? `+${current[key]}` : current[key]}</span>
          </div>
        );
      })}
      {!locked && !canShade && (
        <span className="cover-filter-hint">그늘은 사진 위에 문구를 얹었을 때 조절할 수 있습니다.</span>
      )}
    </div>
  );
}
