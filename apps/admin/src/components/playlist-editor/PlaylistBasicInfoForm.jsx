import React from 'react';
import { Input, Select, Checkbox } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';

/** '기본 정보' 탭. 유저 공유 플레이리스트는 저장되는 항목(제목·공개)만 보여 준다 */
export default function PlaylistBasicInfoForm() {
  const { formData, isUserType, handleChange } = usePlaylistEditor();

  return (
    <div className="ple-fields">
      <Input
        label="플레이리스트 제목 *"
        placeholder="예: 비 오는 날 창가 감성 팝"
        value={formData.title}
        onChange={(e) => handleChange('title', e.target.value)}
        required
      />

      {!isUserType && (
        <>
          <Input
            label="부제목 / 설명"
            placeholder="예: 빗소리와 어울리는 차분한 분위기의 팝 모음"
            value={formData.subtitle}
            onChange={(e) => handleChange('subtitle', e.target.value)}
          />

          <div className="ple-field-row">
            <Select
              label="카테고리"
              value={formData.category}
              onChange={(e) => handleChange('category', e.target.value)}
              options={[
                { value: 'theme', label: '테마' },
                { value: 'genre', label: '장르' },
                { value: 'recommend', label: '추천' },
              ]}
            />
            <Input
              label="카테고리 라벨"
              placeholder="예: sofar"
              value={formData.category_label}
              onChange={(e) => handleChange('category_label', e.target.value)}
            />
          </div>

          {formData.category === 'recommend' ? (
            <div className="ple-toggle-card">
              <span className="ple-toggle-desc">
                추천 분류는 앱 홈 플레이리스트의 '추천' 탭에만 보입니다. 장르·테마 탭에는 나오지 않습니다.
              </span>
            </div>
          ) : (
            <div className="ple-toggle-card">
              <Checkbox
                id="show_in_recommend_cb"
                checked={formData.show_in_recommend === true}
                onChange={(e) => handleChange('show_in_recommend', e.target.checked)}
                label="추천 탭에도 노출"
              />
              <span className="ple-toggle-desc">
                {formData.show_in_recommend
                  ? `${formData.category === 'genre' ? '장르' : '테마'} 탭과 함께 앱 홈 '추천' 탭에도 보입니다.`
                  : `앱 홈 ${formData.category === 'genre' ? '장르' : '테마'} 탭에만 보입니다.`}
              </span>
            </div>
          )}

          {formData.category === 'theme' && (
            <div className="ple-field-row">
              <Input
                label="노출 시작 (MM-DD)"
                placeholder="예: 12-01"
                value={formData.season_start || ''}
                onChange={(e) => handleChange('season_start', e.target.value)}
                helperText="계절·기념일 플레이리스트만 입력합니다. 비우면 항상 노출됩니다."
              />
              <Input
                label="노출 종료 (MM-DD)"
                placeholder="예: 12-26"
                value={formData.season_end || ''}
                onChange={(e) => handleChange('season_end', e.target.value)}
                helperText="매년 반복됩니다. 기간 중에는 홈 추천에 별도 목록으로도 보입니다."
              />
            </div>
          )}

          <div className="ple-field-row">
            <Input
              label="대표 태그"
              placeholder="예: 발라드, 감성"
              value={formData.tags || ''}
              onChange={(e) => handleChange('tags', e.target.value)}
            />
            <Input
              label="작성자"
              placeholder="예: sofar"
              value={formData.author}
              onChange={(e) => handleChange('author', e.target.value)}
            />
          </div>
        </>
      )}

      {isUserType && (
        <Input
          label="작성자 (수정 불가)"
          value={formData.author}
          disabled
          readOnly
          helperText="공유 플레이리스트의 작성자 이름은 변경할 수 없습니다."
        />
      )}

      <div className="ple-toggle-card">
        <Checkbox
          id="is_active_cb"
          checked={formData.is_active}
          onChange={(e) => handleChange('is_active', e.target.checked)}
          label={isUserType ? '공개 (앱에 노출)' : '공개 (앱 메인 화면에 노출)'}
        />
        <span className="ple-toggle-desc">
          {formData.is_active ? '저장하면 바로 앱에 보입니다.' : '저장해도 앱에는 보이지 않습니다.'}
        </span>
      </div>
    </div>
  );
}
