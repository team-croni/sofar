import React from 'react';
import { Input, Checkbox } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';

/** '기본 정보' 탭: 제목 · 작성자 · 공개 여부 */
export default function PlaylistBasicInfoForm() {
  const { formData, isGenre, isNew, isManaged, handleChange } = usePlaylistEditor();

  // 장르 차트는 저장하는 것이 없어 안내만 보여 준다
  if (isGenre) {
    return (
      <div className="ple-fields">
        <p className="ple-note">
          음원 차트로 자동으로 만드는 목록입니다. 앱 홈의 &lsquo;장르&rsquo; 탭에 보이며 직접 고칠 수 없습니다.
        </p>
      </div>
    );
  }

  return (
    <div className="ple-fields">
      <Input
        label="플레이리스트 제목 *"
        placeholder="예: 비 오는 날 창가 감성 팝"
        value={formData.title}
        maxLength={100}
        onChange={(e) => handleChange('title', e.target.value)}
        required
      />

      <Input
        label="작성자 (수정 불가)"
        value={formData.author}
        disabled
        readOnly
        helperText={
          isNew
            ? 'sofar 공식 계정(@sofar)의 플레이리스트로 만들어집니다.'
            : isManaged
              ? '작성자 이름은 바꿀 수 없습니다.'
              : '리스너가 만든 플레이리스트입니다. 작성자와 수록곡은 바꿀 수 없습니다.'
        }
      />

      <div className="ple-toggle-card">
        <Checkbox
          id="is_public_cb"
          checked={formData.is_public}
          onChange={(e) => handleChange('is_public', e.target.checked)}
          label="공개 (앱에 노출)"
        />
        <span className="ple-toggle-desc">
          {formData.is_public
            ? "저장하면 바로 앱 홈 '추천' 탭과 채널에 보입니다."
            : isManaged
              ? "저장해도 앱에는 보이지 않고, '검토 대기'에 들어갑니다."
              : '저장하면 앱과 이 목록에서 보이지 않습니다.'}
        </span>
      </div>
    </div>
  );
}
