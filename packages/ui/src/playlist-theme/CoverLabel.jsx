import React from 'react';
import { COVER_LABEL_STYLES, COVER_LABEL_TONES, cleanCoverText, parseCoverUrl } from './coverLabel.js';
import { coverFilterLayers } from './coverFilter.js';
import './CoverLabel.css';

/** 커버 위에 얹는 "playlist" 문구. 커버 크기에 맞춰 글자 크기가 함께 바뀐다. src와 filter는 사진을 다시 그리는 폴라로이드에만 쓴다 */
export function CoverLabel({ label, src, filter = null }) {
  if (!label) return null;
  const style = COVER_LABEL_STYLES.find((s) => s.value === label.style);
  if (!style) return null;
  const parts = (label.text?.trim() ? [label.text.trim()] : style.parts).map((text) => (
    <span key={text} className="cover-label__text">{text}</span>
  ));
  return (
    <div className={`cover-label cover-label--${style.value} cover-label--${label.tone || 'light'}`} aria-hidden="true">
      {style.value === 'frame' ? (
        <div className="cover-print">
          <div className="cover-print__card">
            {/* 카드·미리보기마다 있는 '… img' 크기 규칙에 걸리지 않게 배경 이미지로 그린다 */}
            {src && <span className="cover-print__photo" style={{ backgroundImage: [...coverFilterLayers(filter, label), `url(${JSON.stringify(src)})`].join(', ') }} />}
            {parts}
          </div>
        </div>
      ) : parts}
    </div>
  );
}

/** 커버 사진 위에 겹치는 필터. 사진과 문구 사이에 둔다 (폴라로이드는 종이 안의 사진에만 겹치므로 CoverLabel이 그린다) */
export function CoverFilterLayer({ filter, label = null }) {
  const layers = label?.style === 'frame' ? [] : coverFilterLayers(filter, label);
  if (!layers.length) return null;
  return <div className="cover-filter" style={{ backgroundImage: layers.join(', ') }} aria-hidden="true" />;
}

/**
 * 커스텀 커버 이미지 + (있으면) 필터 · 문구.
 * cover_url에 담긴 설정을 읽어서 함께 그린다.
 */
export default function PlaylistCoverImage({ url, alt = '', className, onError, draggable = false }) {
  const { src, label, filter } = parseCoverUrl(url);
  return (
    <div className="cover-label-host">
      <img key={src} src={src} alt={alt} className={className} draggable={draggable} onError={onError} />
      <CoverFilterLayer filter={filter} label={label} />
      <CoverLabel label={label} src={src} filter={filter} />
    </div>
  );
}

/** 필름 카메라 날짜 모양의 오늘 날짜: '26 12 22 */
function todayStamp() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `'${two(now.getFullYear() % 100)} ${two(now.getMonth() + 1)} ${two(now.getDate())}`;
}

/**
 * 문구 모양(없음 + 11가지)과 색(밝게/어둡게), 직접 쓴 문구 고르기. 웹 앱 편집 모달과 관리자 편집 화면이 함께 쓴다.
 * - imageSrc: 해시를 뗀 커버 이미지 주소. 없으면 고를 수 없게 막는다
 * - value: { style, tone, text? } | null
 * - filter: 사진에 건 필터. 작은 그림에도 같이 걸어 고른 뒤의 모습을 보여 준다
 */
export function CoverLabelPicker({ imageSrc, value, filter = null, onChange, disabled = false }) {
  const src = (imageSrc || '').trim();
  const locked = disabled || !src;
  const tone = value?.tone || 'light';
  const current = COVER_LABEL_STYLES.find((s) => s.value === value?.style);

  // 모양을 바꿔도 쓰던 문구는 이어 간다. 날짜는 날짜끼리만: 처음 고르면 오늘 날짜로 시작한다
  const pickStyle = (style) => {
    if (style === value?.style) return;
    const kept = value?.style === 'date' ? '' : value?.text;
    const text = cleanCoverText(style, style === 'date' ? todayStamp() : kept);
    onChange(text ? { style, tone, text } : { style, tone });
  };

  return (
    <div className="cover-label-picker-wrap">
      <div className="cover-label-picker" role="radiogroup" aria-label="커버 문구 모양">
        <button
          type="button"
          role="radio"
          aria-checked={!value}
          className={`cover-label-option is-none ${!value ? 'active' : ''}`}
          disabled={locked}
          onClick={() => onChange(null)}
        >
          <span className="cover-label-option__thumb">없음</span>
        </button>
        {COVER_LABEL_STYLES.map((style) => {
          const active = value?.style === style.value;
          const preview = active ? value : { style: style.value, tone };
          return (
            <button
              key={style.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={style.label}
              title={style.label}
              className={`cover-label-option ${active ? 'active' : ''}`}
              disabled={locked}
              onClick={() => pickStyle(style.value)}
            >
              <span className="cover-label-option__thumb">
                {src && <img src={src} alt="" draggable={false} />}
                <span className="cover-label-host">
                  <CoverFilterLayer filter={filter} label={preview} />
                  <CoverLabel label={preview} src={src} filter={filter} />
                </span>
              </span>
              <span className="cover-label-option__name">{style.label}</span>
            </button>
          );
        })}
      </div>
      {current?.custom && !locked && (
        <label className="cover-label-text">
          <span className="cover-label-text__name">{current.value === 'date' ? '날짜' : '문구'}</span>
          <input
            type="text"
            value={value.text || ''}
            placeholder={current.parts[0]}
            onChange={(e) => onChange({ ...value, text: cleanCoverText(current.value, e.target.value) })}
          />
          <span className="cover-label-text__hint">
            {current.value === 'date' ? '비워 두면 기본 날짜가 나옵니다.' : `한글 ${Math.floor(current.custom / 2)}자, 영문 ${current.custom}자까지 쓸 수 있습니다.`}
          </span>
        </label>
      )}
      {value && !locked && !current?.plain && (
        <div className="cover-label-tones" role="radiogroup" aria-label="문구 색">
          {COVER_LABEL_TONES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={tone === t.value}
              className={`cover-label-tone ${tone === t.value ? 'active' : ''}`}
              onClick={() => onChange({ ...value, tone: t.value })}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
