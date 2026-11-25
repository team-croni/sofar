import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import { Button, Checkbox, Input, Select } from '../components/ui';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './AutomationPage.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

const TYPE_LABELS = { genre: '장르', era: '시대', mood: '분위기', situation: '상황' };
const VALUE_LABELS = {
  pop: '해외 팝',
  hiphop: '힙합',
  rnb: 'R&B',
  indie: '인디',
  ballad: '발라드',
  jazz: '재즈',
  lofi: '로파이',
  ost: 'OST',
  dance: '댄스',
  '1990s': '1990년대',
  '2000s': '2000년대',
  '2010s': '2010년대',
  '2020s': '2020년대',
  late_night: '늦은 밤',
  chill: '잔잔한',
  upbeat: '신나는',
  rainy: '비 오는 날',
  drive: '드라이브',
  study: '공부',
  work: '일할 때',
  workout: '운동',
};

const keyLabel = (key) => {
  const [type, value] = key.split(':');
  return `${TYPE_LABELS[type] || type} · ${VALUE_LABELS[value] || value}`;
};

const NUMBER_FIELDS = [
  { name: 'trackCount', label: '플레이리스트당 곡 수', min: 5, max: 50 },
  { name: 'minTracks', label: '최소 곡 수', min: 5, max: 50, help: '이보다 적게 모이거나 매칭되면 그 카테고리는 받지 않습니다.' },
  { name: 'maxPerArtist', label: '아티스트당 최대 곡 수', min: 1, max: 5 },
];

function validate(form, maxCategories) {
  if (!form) return null;
  for (const f of NUMBER_FIELDS) {
    const v = form[f.name];
    if (!Number.isInteger(v) || v < f.min || v > f.max) return `${f.label}는 ${f.min}–${f.max} 사이여야 합니다.`;
  }
  if (form.minTracks > form.trackCount) return '최소 곡 수는 플레이리스트당 곡 수보다 클 수 없습니다.';
  if (form.categories.length > maxCategories) return `카테고리는 최대 ${maxCategories}개입니다.`;
  if (form.categories.some((c) => (c.title || '').length > 60)) return '카테고리 제목은 60자 이하여야 합니다.';
  return null;
}

export default function AutomationPage() {
  const { adminKey } = useAdmin();
  const { showSuccessToast, showErrorToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(null);
  const [newKey, setNewKey] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['curation-feed-settings', adminKey],
    enabled: Boolean(adminKey),
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/settings`, {
        headers: { 'x-admin-key': adminKey },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  useEffect(() => {
    if (data?.data) setForm(structuredClone(data.data));
  }, [data]);

  const maxCategories = data?.options?.maxCategories ?? 40;
  const allKeys = useMemo(
    () =>
      Object.entries(data?.options?.categoryValues || {}).flatMap(([type, values]) =>
        values.map((v) => `${type}:${v}`),
      ),
    [data],
  );
  const unusedKeys = form ? allKeys.filter((k) => !form.categories.some((c) => c.key === k)) : [];
  const isDirty = Boolean(form && data?.data) && JSON.stringify(form) !== JSON.stringify(data.data);
  const error = validate(form, maxCategories);

  const update = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const updateCategory = (index, patch) =>
    setForm((prev) => ({
      ...prev,
      categories: prev.categories.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    }));
  const moveCategory = (index, dir) =>
    setForm((prev) => {
      const next = [...prev.categories];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, categories: next };
    });
  const removeCategory = (index) =>
    setForm((prev) => ({ ...prev, categories: prev.categories.filter((_, i) => i !== index) }));
  const addCategory = () => {
    if (!newKey) return;
    setForm((prev) => ({ ...prev, categories: [...prev.categories, { key: newKey }] }));
    setNewKey('');
  };

  const handleSave = async () => {
    if (error) {
      showErrorToast(error);
      return;
    }
    setIsSaving(true);
    try {
      const body = {
        ...form,
        categories: form.categories.map((c) => (c.title?.trim() ? { key: c.key, title: c.title.trim() } : { key: c.key })),
      };
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
      queryClient.setQueryData(['curation-feed-settings', adminKey], (prev) => ({
        ...prev,
        configured: true,
        data: json.data,
      }));
      showSuccessToast('자동화 설정을 저장했습니다.', '저장 완료');
    } catch (e) {
      showErrorToast(e.message || '설정을 저장하지 못했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  const headerActions = (
    <Button
      variant="primary"
      size="sm"
      onClick={handleSave}
      disabled={!form || isSaving || (!isDirty && data?.configured) || Boolean(error)}
      leadingIcon={isSaving ? <Loader2 size={14} className="auto-spin" /> : <Save size={14} />}
    >
      저장
    </Button>
  );

  return (
    <AdminLayout pageTitle="자동화 설정" activeTab="automation" headerActions={headerActions}>
      <div className="auto-page">
        {isLoading || (!form && !isError) ? (
          <div className="auto-loading">
            <Loader2 size={22} className="auto-spin" />
          </div>
        ) : isError ? (
          <div className="auto-notice error">
            <AlertTriangle size={16} />
            설정을 불러오지 못했습니다. 관리자 키와 API 서버를 확인해 주세요.
          </div>
        ) : (
          <>
            {data?.success === false && (
              <div className="auto-notice error">
                <AlertTriangle size={16} />
                {data.message}
              </div>
            )}
            {data?.success !== false && !data?.configured && (
              <div className="auto-notice">
                아직 저장한 설정이 없어 피드 발신자가 기본값을 씁니다. 저장하면 이 값이 적용됩니다.
              </div>
            )}
            {error && (
              <div className="auto-notice error">
                <AlertTriangle size={16} />
                {error}
              </div>
            )}

            <section className="auto-card">
              <div className="auto-card-head">
                <h3>외부 큐레이션 피드</h3>
                <p>외부 큐레이션 피드로 받은 플레이리스트는 큐레이션 목록에 &lsquo;피드&rsquo; 표시와 함께 들어옵니다.</p>
              </div>
              <div className="auto-toggles">
                <Checkbox
                  id="feed-enabled"
                  label="피드 받기"
                  checked={form.enabled}
                  onChange={(e) => update({ enabled: e.target.checked })}
                />
                <Checkbox
                  id="feed-auto-publish"
                  label="받은 즉시 게시 (끄면 관리자 승인 후 게시)"
                  checked={form.autoPublish}
                  onChange={(e) => update({ autoPublish: e.target.checked })}
                />
                <Checkbox
                  id="feed-require-verified"
                  label="음원 카탈로그로 확인된 곡만 받기"
                  checked={form.requireVerified}
                  onChange={(e) => update({ requireVerified: e.target.checked })}
                />
              </div>
            </section>

            <section className="auto-card">
              <div className="auto-card-head">
                <h3>곡 수 기준</h3>
              </div>
              <div className="auto-number-grid">
                {NUMBER_FIELDS.map((f) => (
                  <Input
                    key={f.name}
                    id={`feed-${f.name}`}
                    type="number"
                    label={`${f.label} (${f.min}–${f.max})`}
                    min={f.min}
                    max={f.max}
                    step={1}
                    value={Number.isFinite(form[f.name]) ? form[f.name] : ''}
                    onChange={(e) => update({ [f.name]: e.target.value === '' ? NaN : Number(e.target.value) })}
                    helperText={f.help}
                  />
                ))}
              </div>
            </section>

            <section className="auto-card">
              <div className="auto-card-head">
                <h3>
                  카테고리 <span className="auto-count">{form.categories.length} / {maxCategories}</span>
                </h3>
                <p>표시 제목을 비워 두면 피드 발신자의 기본 제목을 씁니다. 위에 있을수록 먼저 만듭니다.</p>
              </div>

              {form.categories.length === 0 ? (
                <p className="auto-empty">카테고리가 없습니다. 아래에서 추가해 주세요.</p>
              ) : (
                <ul className="auto-category-list">
                  {form.categories.map((c, i) => (
                    <li key={c.key} className="auto-category-row">
                      <div className="auto-category-key">
                        <span className="auto-category-label">{keyLabel(c.key)}</span>
                        <code>{c.key}</code>
                      </div>
                      <Input
                        id={`feed-cat-${c.key}`}
                        size="sm"
                        placeholder="표시 제목 (선택)"
                        value={c.title || ''}
                        maxLength={60}
                        onChange={(e) => updateCategory(i, { title: e.target.value })}
                        className="auto-category-title"
                        aria-label={`${keyLabel(c.key)} 표시 제목`}
                      />
                      <div className="auto-category-actions">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={i === 0}
                          onClick={() => moveCategory(i, -1)}
                          title="위로 이동"
                          aria-label="위로 이동"
                          leadingIcon={<ArrowUp size={13} />}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={i === form.categories.length - 1}
                          onClick={() => moveCategory(i, 1)}
                          title="아래로 이동"
                          aria-label="아래로 이동"
                          leadingIcon={<ArrowDown size={13} />}
                        />
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => removeCategory(i)}
                          title="삭제"
                          aria-label="삭제"
                          leadingIcon={<Trash2 size={13} />}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="auto-category-add">
                <Select
                  id="feed-new-category"
                  size="sm"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder={unusedKeys.length ? '추가할 카테고리 선택' : '모든 카테고리를 추가했습니다'}
                  disabled={unusedKeys.length === 0 || form.categories.length >= maxCategories}
                  options={unusedKeys.map((k) => ({ value: k, label: `${keyLabel(k)} (${k})` }))}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={addCategory}
                  disabled={!newKey || form.categories.length >= maxCategories}
                  leadingIcon={<Plus size={14} />}
                >
                  추가
                </Button>
              </div>
            </section>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
