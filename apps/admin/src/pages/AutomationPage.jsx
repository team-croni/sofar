import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, Inbox, Loader2, Plus, Rss, Save, Sparkles, Trash2 } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import { Button, Checkbox, Input, KpiCard, SectionCard } from '../components/ui';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './AutomationPage.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

const TYPE_LABELS = { genre: '장르', era: '시대', mood: '분위기', situation: '상황' };
/** 피드 발신자의 태그 목록을 아직 받지 못했을 때만 쓰는 이름 (발신자 이름과 같게 맞춘다) */
const VALUE_LABELS = {
  pop: '팝송',
  hiphop: '힙합',
  rnb: 'R&B',
  indie: '인디',
  ballad: '발라드',
  jazz: '재즈',
  lofi: '로파이',
  ost: 'OST',
  dance: '댄스',
  electronic: '일렉트로닉',
  rock: '록·밴드',
  folk: '포크·어쿠스틱',
  classical: '클래식',
  '1990s': '90년대',
  '2000s': '2000년대',
  '2010s': '2010년대',
  '2020s': '2020년대',
  late_night: '새벽 감성',
  chill: '잔잔한',
  upbeat: '신나는',
  rainy: '비 오는 날',
  drive: '드라이브',
  study: '공부·집중',
  work: '노동요',
  workout: '운동',
};

const TYPE_ORDER = ['genre', 'era', 'mood', 'situation'];
/** 조합 하나에 넣을 수 있는 태그 수 (종류마다 하나) */
const MAX_COMBO_TAGS = 3;
/** 곡에 직접 붙은 수가 이보다 적은 태그는 조합에서 곡이 모자라기 쉽다 */
const THIN_TAG_TRACKS = 30;
/** 최근 요청은 처음에 이만큼만 보여 준다 (서버는 최근 30건까지 준다) */
const REQUESTS_SHOWN = 5;

/** 고른 태그들을 표준 순서의 키로: { era: 'era:2000s', genre: 'genre:hiphop' } → 'genre:hiphop+era:2000s' */
const comboKeyOf = (picked) =>
  TYPE_ORDER.map((t) => picked[t])
    .filter(Boolean)
    .join('+');

/** 세부 조건 폼의 빈 상태 (입력 칸은 문자열로 둔다) */
const EMPTY_OPTIONS = {
  yearFrom: '',
  yearTo: '',
  recentMonths: '',
  region: '',
  popularity: '',
  trackCount: '',
  maxPerArtist: '',
  excludeTags: [],
  onlyArtists: '',
  excludeArtists: '',
};
const REGION_CHOICES = [
  ['', '상관없음'],
  ['domestic', '국내 곡'],
  ['foreign', '해외 곡'],
];
const RECENT_CHOICES = [
  ['', '상관없음'],
  ['3', '최근 3개월'],
  ['6', '최근 6개월'],
  ['12', '최근 1년'],
  ['24', '최근 2년'],
];
const POPULARITY_CHOICES = [
  ['', '상관없음'],
  ['hits', '잘 알려진 곡 위주'],
  ['deep', '덜 알려진 곡 위주'],
];
const CURRENT_YEAR = new Date().getFullYear();

const splitNames = (text) =>
  [...new Set(String(text || '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];
const intOrNull = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

/** 폼 → 요청에 보낼 세부 조건 (비어 있는 항목은 뺀다). 서버가 다시 검증한다 */
function toRequestOptions(o) {
  const out = {};
  const yf = intOrNull(o.yearFrom);
  const yt = intOrNull(o.yearTo);
  if (yf !== null) out.yearFrom = yf;
  if (yt !== null) out.yearTo = yt;
  const rm = intOrNull(o.recentMonths);
  if (rm !== null) out.recentMonths = rm;
  if (o.region) out.region = o.region;
  if (o.popularity) out.popularity = o.popularity;
  const tc = intOrNull(o.trackCount);
  if (tc !== null) out.trackCount = tc;
  const mpa = intOrNull(o.maxPerArtist);
  if (mpa !== null) out.maxPerArtist = mpa;
  if (o.excludeTags?.length) out.excludeTags = o.excludeTags;
  const only = splitNames(o.onlyArtists);
  if (only.length) out.onlyArtists = only;
  const ex = splitNames(o.excludeArtists);
  if (ex.length) out.excludeArtists = ex;
  return out;
}

/** 세부 조건 한 줄 요약: "2005–2012년 · 국내 곡 · OST 제외" */
function describeOptions(o, tagLabelOf) {
  if (!o) return '';
  const parts = [];
  if (o.yearFrom != null || o.yearTo != null) {
    parts.push(
      o.yearFrom != null && o.yearTo != null
        ? o.yearFrom === o.yearTo
          ? `${o.yearFrom}년`
          : `${Math.min(o.yearFrom, o.yearTo)}–${Math.max(o.yearFrom, o.yearTo)}년`
        : o.yearFrom != null
          ? `${o.yearFrom}년 이후`
          : `${o.yearTo}년 이전`,
    );
  }
  if (o.recentMonths != null) parts.push(`최근 ${o.recentMonths}개월 발표곡`);
  if (o.region === 'domestic') parts.push('국내 곡');
  if (o.region === 'foreign') parts.push('해외 곡');
  if (o.popularity === 'hits') parts.push('잘 알려진 곡 위주');
  if (o.popularity === 'deep') parts.push('덜 알려진 곡 위주');
  if (o.excludeTags?.length) parts.push(`${o.excludeTags.map(tagLabelOf).join('·')} 제외`);
  if (o.onlyArtists?.length) parts.push(`${o.onlyArtists.join('·')}만`);
  if (o.excludeArtists?.length) parts.push(`아티스트 ${o.excludeArtists.length}팀 제외`);
  if (o.trackCount != null) parts.push(`${o.trackCount}곡`);
  if (o.maxPerArtist != null) parts.push(`아티스트당 ${o.maxPerArtist}곡`);
  return parts.join(' · ');
}

const NUMBER_FIELDS = [
  { name: 'trackCount', label: '플레이리스트당 곡 수', min: 5, max: 50, hint: '5–50곡' },
  { name: 'minTracks', label: '최소 곡 수', min: 5, max: 50, hint: '이보다 적게 모이면 만들지 않습니다' },
  { name: 'maxPerArtist', label: '아티스트당 최대 곡 수', min: 1, max: 5, hint: '한 플레이리스트에서 1–5곡' },
];

const REQUEST_STATUS = {
  pending: { label: '대기 중', variant: 'secondary' },
  claimed: { label: '만드는 중', variant: 'primary' },
  done: { label: '완료', variant: 'primary' },
  failed: { label: '실패', variant: 'secondary' },
};

const REJECT_LABELS = [
  [/^deferred/, '다음 전송으로 미룸'],
  [/^tracks:/, '곡 부족'],
  [/disabled/, '피드 꺼짐'],
];

/** 처리 결과 요약: "생성 2 · 갱신 1 · 다음 전송으로 미룸 1" */
function summarizeRun(result) {
  const parts = [];
  const count = (status) => result.accepted.filter((a) => a.status === status).length;
  for (const [status, label] of [['created', '생성'], ['updated', '갱신'], ['unchanged', '그대로']]) {
    const n = count(status);
    if (n) parts.push(`${label} ${n}`);
  }
  const rejected = {};
  for (const r of result.rejected) {
    const label = REJECT_LABELS.find(([re]) => re.test(r.reason))?.[1] || '오류';
    rejected[label] = (rejected[label] || 0) + 1;
  }
  for (const [label, n] of Object.entries(rejected)) parts.push(`${label} ${n}`);
  return parts.join(' · ') || '받은 플레이리스트 없음';
}

const formatTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** 짧은 상태 ("가능 · 20곡" / "곡 부족") — 자세한 내용은 catalogSummary를 title로 */
const catalogShort = (entry) =>
  entry.ready
    ? `가능 · ${entry.sendableTracks}곡`
    : /곡/.test(entry.reason || '')
      ? '곡 부족'
      : /단독|조합/.test(entry.reason || '')
        ? '단독 불가'
        : '만들 수 없음';

/** 발신자가 보낸 상태 한 줄 요약 */
const catalogSummary = (entry) =>
  entry.ready
    ? `만들 수 있음 · ${entry.sendableTracks}곡`
    : entry.reason || '지금은 만들 수 없음';

function validate(form, maxCategories) {
  if (!form) return null;
  for (const f of NUMBER_FIELDS) {
    const v = form[f.name];
    if (!Number.isInteger(v) || v < f.min || v > f.max) return `${f.label}는 ${f.min}–${f.max} 사이여야 합니다.`;
  }
  if (form.minTracks > form.trackCount) return '최소 곡 수는 플레이리스트당 곡 수보다 클 수 없습니다.';
  if (!Number.isInteger(form.publishPerDay) || form.publishPerDay < 1 || form.publishPerDay > 10)
    return '하루 발행 수는 1–10 사이여야 합니다.';
  if (form.categories.length > maxCategories) return `발행 후보는 최대 ${maxCategories}개입니다.`;
  if (form.categories.some((c) => (c.title || '').length > 60)) return '후보 제목은 60자 이하여야 합니다.';
  return null;
}

/** 설정 한 줄: 왼쪽에 이름과 짧은 설명, 오른쪽에 컨트롤 */
function SettingRow({ htmlFor, label, hint, children, disabled = false }) {
  return (
    <div className={`auto-setting ${disabled ? 'is-disabled' : ''}`}>
      <div className="auto-setting-text">
        <label htmlFor={htmlFor} className="auto-setting-label">
          {label}
        </label>
        {hint && <span className="auto-setting-hint">{hint}</span>}
      </div>
      <div className="auto-setting-control">{children}</div>
    </div>
  );
}

export default function AutomationPage() {
  const { adminKey } = useAdmin();
  const navigate = useNavigate();
  const { showSuccessToast, showErrorToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(null);
  // 태그 선택기에서 고른 태그 (종류마다 하나)
  const [picked, setPicked] = useState({});
  // 만들기 요청의 세부 조건 (요청을 보낸 뒤에도 남겨 둔다: 같은 조건으로 여러 태그를 요청하기 쉽게)
  const [opts, setOpts] = useState(EMPTY_OPTIONS);
  const [showOptions, setShowOptions] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [showAllRequests, setShowAllRequests] = useState(false);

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
    // 받은 플레이리스트를 뒤에서 처리하는 동안에는 진행 상황을 자주 새로 읽는다
    refetchInterval: (query) => (query.state.data?.run?.pending > 0 ? 5000 : false),
  });

  const requestsQuery = useQuery({
    queryKey: ['curation-feed-requests', adminKey],
    enabled: Boolean(adminKey),
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/requests`, {
        headers: { 'x-admin-key': adminKey },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    // 대기 중이거나 만드는 중인 요청이 있으면 5초마다 새로 읽는다
    refetchInterval: (query) =>
      (query.state.data?.data || []).some((r) => r.status === 'pending' || r.status === 'claimed') ? 5000 : false,
  });
  const requests = requestsQuery.data?.data || [];

  // 설정 값이 바뀌었을 때만 폼을 다시 채운다 (처리 상태만 새로 읽힐 때 편집 중인 값을 지우지 않도록)
  const savedJson = data?.data ? JSON.stringify(data.data) : null;
  useEffect(() => {
    if (savedJson) setForm(JSON.parse(savedJson));
  }, [savedJson]);

  const maxCategories = data?.options?.maxCategories ?? 40;
  const catalog = data?.catalog ?? null;
  const catalogByKey = useMemo(() => new Map((catalog?.entries || []).map((e) => [e.key, e])), [catalog]);

  /** 고를 수 있는 태그: 발신자가 보낸 목록(발신자 쪽에 있는 태그). 아직 없으면 sofar 기본 목록 */
  const tagGroups = useMemo(() => {
    const singles = (catalog?.entries || []).filter((e) => !e.key.includes('+'));
    const tags = singles.length
      ? singles.map((e) => ({ key: e.key, label: e.label, entry: e }))
      : Object.entries(data?.options?.categoryValues || {}).flatMap(([type, values]) =>
          values.map((v) => ({ key: `${type}:${v}`, label: VALUE_LABELS[v] || v, entry: null })),
        );
    return TYPE_ORDER.map((type) => ({
      type,
      tags: tags
        .filter((t) => t.key.startsWith(`${type}:`))
        .sort(
          (a, b) =>
            (b.entry?.support ?? 0) - (a.entry?.support ?? 0) ||
            (b.entry?.taggedTracks ?? 0) - (a.entry?.taggedTracks ?? 0) ||
            a.key.localeCompare(b.key),
        ),
    })).filter((g) => g.tags.length > 0);
  }, [catalog, data]);

  const tagLabelOf = (tag) => catalogByKey.get(tag)?.label || VALUE_LABELS[tag.split(':')[1]] || tag.split(':')[1] || tag;
  /** "genre:hiphop+era:2000s" → "힙합 + 2000년대" */
  const keyLabel = (key) => key.split('+').map(tagLabelOf).join(' + ');

  const requestOptions = useMemo(() => toRequestOptions(opts), [opts]);
  const optionCount = Object.keys(requestOptions).length;
  const optionSummary = describeOptions(requestOptions, tagLabelOf);
  const updateOpts = (patch) => setOpts((prev) => ({ ...prev, ...patch }));
  const toggleExcludeTag = (key) =>
    setOpts((prev) => ({
      ...prev,
      excludeTags: prev.excludeTags.includes(key) ? prev.excludeTags.filter((k) => k !== key) : [...prev.excludeTags, key].slice(0, 10),
    }));
  /** 빼는 태그로 고를 수 있는 것: 장르·시대 (곡에 직접 붙는 태그) */
  const excludableGroups = tagGroups.filter((g) => g.type === 'genre' || g.type === 'era');

  const pickedKey = comboKeyOf(picked);
  /**
   * 곡에 직접 붙은 태그가 적은 태그(분위기·상황에 흔함)를 둘 이상 묶으면, 모든 태그에 맞는 곡이 거의 없다.
   * 조합은 만들어 봐야 알지만, 이 경우는 미리 알려 준다.
   */
  const thinTags = Object.values(picked).filter((k) => k && (catalogByKey.get(k)?.taggedTracks ?? 0) < THIN_TAG_TRACKS);
  const comboLikelyShort = Object.values(picked).filter(Boolean).length > 1 && thinTags.length >= 2;
  const pickedCount = Object.values(picked).filter(Boolean).length;
  const pickedIsCandidate = Boolean(form?.categories.some((c) => c.key === pickedKey));
  const togglePick = (type, key) =>
    setPicked((prev) => {
      if (prev[type] === key) return { ...prev, [type]: undefined };
      const count = Object.entries(prev).filter(([t, v]) => v && t !== type).length;
      return count >= MAX_COMBO_TAGS ? prev : { ...prev, [type]: key };
    });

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
  const addPickedAsCandidate = () => {
    if (!pickedKey || pickedIsCandidate) return;
    setForm((prev) => ({ ...prev, categories: [...prev.categories, { key: pickedKey }] }));
    showSuccessToast(`후보에 넣었습니다. 저장하면 적용됩니다.`);
  };

  /** 바로 만들기: 고른 태그(또는 조합)로 새 플레이리스트 한 편을 요청한다 */
  const requestNow = async () => {
    if (!pickedKey) return;
    setIsRequesting(true);
    try {
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(optionCount ? { keys: [pickedKey], options: requestOptions } : { keys: [pickedKey] }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
      showSuccessToast(
        `${keyLabel(pickedKey)}${optionSummary ? ` (${optionSummary})` : ''} — 1분 안팎으로 외부 피드에 들어옵니다.`,
        '요청 완료',
      );
      setPicked({});
      requestsQuery.refetch();
    } catch (e) {
      showErrorToast(e.message || '요청하지 못했습니다.');
    } finally {
      setIsRequesting(false);
    }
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
      leadingIcon={isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
    >
      저장
    </Button>
  );

  const running = data?.run?.pending > 0;
  const lastRun = data?.run?.last;
  const publishOff = !form?.publishEnabled;
  // 로딩 중에는 AdminLayout이 공용 로딩 표시를 보여 준다. 본문은 form이 생긴 뒤에만 그린다
  const isPageLoading = isLoading || (!form && !isError);

  return (
    <AdminLayout
      pageTitle="자동화 설정"
      activeTab="automation"
      headerActions={headerActions}
      loading={isPageLoading}
      loadingMessage="자동화 설정을 불러오고 있습니다"
    >
      <div className="auto-page">
        {isPageLoading ? null : isError ? (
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
            {error && (
              <div className="auto-notice error">
                <AlertTriangle size={16} />
                {error}
              </div>
            )}

            {/* ── 한눈에 보는 상태 (다른 페이지와 같은 상단 카드) ── */}
            <div className="auto-kpi-grid admin-stagger">
              <KpiCard
                label="피드"
                value={form.enabled ? '받는 중' : '꺼짐'}
                subText={form.autoPublish ? '받자마자 게시' : '제목 정하고 게시'}
                tagText={form.enabled ? '켜짐' : '꺼짐'}
                tagVariant={form.enabled ? 'success' : 'default'}
                topRight={<Rss size={18} />}
              />
              <KpiCard
                label="자동 발행"
                value={publishOff ? '꺼짐' : `하루 ${form.publishPerDay}편`}
                subText={`매일 07:00 · 후보 ${form.categories.length}개${form.publishExplore ? ' + 섞기' : ''}`}
                tagText={publishOff ? '꺼짐' : '켜짐'}
                tagVariant={publishOff ? 'default' : 'success'}
                topRight={<CalendarClock size={18} />}
              />
              <KpiCard
                label="최근 수신"
                value={running ? '처리 중' : lastRun ? (lastRun.error ? '실패' : summarizeRun(lastRun.result)) : '없음'}
                subText={lastRun ? formatTime(lastRun.receivedAt) : '아직 받은 플레이리스트가 없습니다'}
                tagText={running ? `${lastRun?.playlists ?? ''}개 처리 중` : lastRun ? (lastRun.error ? '확인 필요' : '완료') : undefined}
                tagVariant={running ? 'info' : lastRun?.error ? 'warning' : 'success'}
                topRight={running ? <Loader2 size={18} className="animate-spin" /> : <Inbox size={18} />}
                title={lastRun?.error || undefined}
              />
            </div>

            {/* ── 플레이리스트 만들기 ── */}
            <SectionCard
              title="플레이리스트 만들기"
              description={
                <span title="태그 하나는 그 카테고리로, 여러 개는 모든 태그에 맞는 곡으로 만듭니다. 피드 발신자가 1분 안팎으로 만들어 승인 대기로 보냅니다.">
                  태그를 골라 새 플레이리스트를 요청합니다. 종류마다 하나, 최대 {MAX_COMBO_TAGS}개.
                </span>
              }
            >

              <div className="auto-tag-picker" role="group" aria-label="태그 고르기">
                {tagGroups.map((g) => (
                  <div key={g.type} className="auto-tag-group">
                    <span className="auto-tag-type">{TYPE_LABELS[g.type] || g.type}</span>
                    <div className="auto-tag-chips">
                      {g.tags.map((t) => {
                        const selected = picked[g.type] === t.key;
                        const blocked = !selected && !picked[g.type] && pickedCount >= MAX_COMBO_TAGS;
                        const weak = t.entry && !t.entry.ready && !t.entry.taggedTracks;
                        return (
                          <button
                            key={t.key}
                            type="button"
                            className={`auto-chip ${selected ? 'is-selected' : ''} ${weak ? 'is-weak' : ''}`}
                            aria-pressed={selected}
                            disabled={blocked}
                            title={t.entry ? catalogSummary(t.entry) : t.key}
                            onClick={() => togglePick(g.type, t.key)}
                          >
                            {t.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <details className="auto-options" open={showOptions} onToggle={(e) => setShowOptions(e.currentTarget.open)}>
                <summary className="auto-options-summary">
                  세부 조건
                  {optionCount > 0 ? (
                    <span className="auto-options-active">{optionSummary}</span>
                  ) : (
                    <span className="auto-muted">발매 연도 · 최근 발표곡 · 국내/해외 · 알려진 정도 · 제외 태그 · 아티스트</span>
                  )}
                </summary>
                <div className="auto-options-body">
                  <div className="auto-tag-group">
                    <span className="auto-tag-type">발매 연도</span>
                    <div className="auto-options-row">
                      <Input
                        type="number"
                        size="sm"
                        className="auto-num"
                        aria-label="발매 연도 시작"
                        placeholder="부터"
                        min={1950}
                        max={CURRENT_YEAR}
                        value={opts.yearFrom}
                        onChange={(e) => updateOpts({ yearFrom: e.target.value })}
                      />
                      <span className="auto-muted">–</span>
                      <Input
                        type="number"
                        size="sm"
                        className="auto-num"
                        aria-label="발매 연도 끝"
                        placeholder="까지"
                        min={1950}
                        max={CURRENT_YEAR}
                        value={opts.yearTo}
                        onChange={(e) => updateOpts({ yearTo: e.target.value })}
                      />
                      <span className="auto-muted auto-options-hint">연도를 모르는 곡은 빠집니다</span>
                    </div>
                  </div>

                  <div className="auto-tag-group">
                    <span className="auto-tag-type">최근 발표곡</span>
                    <div className="auto-tag-chips" role="radiogroup" aria-label="최근 발표곡">
                      {RECENT_CHOICES.map(([v, label]) => (
                        <button
                          key={v || 'any'}
                          type="button"
                          role="radio"
                          aria-checked={opts.recentMonths === v}
                          className={`auto-chip ${opts.recentMonths === v ? 'is-selected' : ''}`}
                          onClick={() => updateOpts({ recentMonths: v })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="auto-muted auto-options-hint">만드는 날 기준 · 발매일을 모르는 곡은 빠집니다</span>
                  </div>

                  <div className="auto-tag-group">
                    <span className="auto-tag-type">국내·해외</span>
                    <div className="auto-tag-chips" role="radiogroup" aria-label="국내·해외">
                      {REGION_CHOICES.map(([v, label]) => (
                        <button
                          key={v || 'any'}
                          type="button"
                          role="radio"
                          aria-checked={opts.region === v}
                          className={`auto-chip ${opts.region === v ? 'is-selected' : ''}`}
                          onClick={() => updateOpts({ region: v })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="auto-tag-group">
                    <span className="auto-tag-type">알려진 정도</span>
                    <div className="auto-tag-chips" role="radiogroup" aria-label="알려진 정도">
                      {POPULARITY_CHOICES.map(([v, label]) => (
                        <button
                          key={v || 'any'}
                          type="button"
                          role="radio"
                          aria-checked={opts.popularity === v}
                          className={`auto-chip ${opts.popularity === v ? 'is-selected' : ''}`}
                          onClick={() => updateOpts({ popularity: v })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {excludableGroups.length > 0 && (
                    <div className="auto-tag-group">
                      <span className="auto-tag-type">빼는 태그</span>
                      <div className="auto-tag-chips" role="group" aria-label="빼는 태그">
                        {excludableGroups.flatMap((g) =>
                          g.tags.map((t) => {
                            const on = opts.excludeTags.includes(t.key);
                            return (
                              <button
                                key={t.key}
                                type="button"
                                aria-pressed={on}
                                disabled={Object.values(picked).includes(t.key)}
                                title={Object.values(picked).includes(t.key) ? '만들 태그로 고른 태그입니다' : `${t.label} 곡은 빼기`}
                                className={`auto-chip ${on ? 'is-selected' : ''}`}
                                onClick={() => toggleExcludeTag(t.key)}
                              >
                                {t.label}
                              </button>
                            );
                          }),
                        )}
                      </div>
                    </div>
                  )}

                  <div className="auto-tag-group">
                    <span className="auto-tag-type">아티스트</span>
                    <div className="auto-options-stack">
                      <Input
                        size="sm"
                        aria-label="이 아티스트의 곡만"
                        placeholder="이 아티스트의 곡만 (쉼표로 구분, 예: 아이유, 성시경)"
                        value={opts.onlyArtists}
                        onChange={(e) => updateOpts({ onlyArtists: e.target.value })}
                      />
                      <Input
                        size="sm"
                        aria-label="뺄 아티스트"
                        placeholder="뺄 아티스트 (쉼표로 구분)"
                        value={opts.excludeArtists}
                        onChange={(e) => updateOpts({ excludeArtists: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="auto-tag-group">
                    <span className="auto-tag-type">곡 수</span>
                    <div className="auto-options-row">
                      <Input
                        type="number"
                        size="sm"
                        className="auto-num"
                        aria-label="이 요청의 곡 수"
                        placeholder={String(form?.trackCount ?? 20)}
                        min={5}
                        max={50}
                        value={opts.trackCount}
                        onChange={(e) => updateOpts({ trackCount: e.target.value })}
                      />
                      <span className="auto-muted">곡 · 아티스트당</span>
                      <Input
                        type="number"
                        size="sm"
                        className="auto-num"
                        aria-label="이 요청의 아티스트당 최대 곡 수"
                        placeholder={String(form?.maxPerArtist ?? 2)}
                        min={1}
                        max={5}
                        value={opts.maxPerArtist}
                        onChange={(e) => updateOpts({ maxPerArtist: e.target.value })}
                      />
                      <span className="auto-muted auto-options-hint">비워 두면 아래 설정값</span>
                    </div>
                  </div>

                  {optionCount > 0 && (
                    <div className="auto-options-foot">
                      <Button variant="secondary" size="sm" onClick={() => setOpts(EMPTY_OPTIONS)}>
                        조건 지우기
                      </Button>
                    </div>
                  )}
                </div>
              </details>

              <div className={`auto-actionbar ${pickedKey ? 'has-pick' : ''}`}>
                <div className="auto-selection" aria-live="polite">
                  {pickedKey ? (
                    <>
                      <strong className="auto-ellipsis">{keyLabel(pickedKey)}</strong>
                      <span
                        className={`auto-status-text ${catalogByKey.get(pickedKey)?.ready ? 'ready' : ''} ${comboLikelyShort ? 'warn' : ''}`}
                        title={
                          comboLikelyShort
                            ? `${thinTags.map(tagLabelOf).join(', ')}은(는) 곡에 붙은 태그가 적어 함께 조합하면 맞는 곡이 거의 없습니다. 하나를 빼 보세요.`
                            : undefined
                        }
                      >
                        {optionCount > 0
                          ? `조건 ${optionCount}개 적용 · 만들 때 확인`
                          : catalogByKey.has(pickedKey)
                          ? catalogShort(catalogByKey.get(pickedKey))
                          : comboLikelyShort
                            ? '곡이 부족할 수 있음'
                            : pickedCount > 1
                              ? '만들 때 확인'
                              : '지금은 만들 수 없음'}
                      </span>
                    </>
                  ) : (
                    <span className="auto-muted">위에서 태그를 고르세요</span>
                  )}
                </div>
                <div className="auto-actions">
                  {pickedCount > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => setPicked({})}>
                      해제
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={addPickedAsCandidate}
                    disabled={!pickedKey || pickedIsCandidate || form.categories.length >= maxCategories}
                    leadingIcon={<Plus size={14} />}
                    title="자동 발행 후보에 넣습니다 (저장해야 적용)"
                  >
                    {pickedIsCandidate ? '후보에 있음' : '후보에 추가'}
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={requestNow}
                    disabled={!pickedKey || isRequesting}
                    leadingIcon={isRequesting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  >
                    만들기
                  </Button>
                </div>
              </div>

              {requests.length > 0 && (
                <div className="auto-sub">
                  <h4 className="auto-subhead">
                    최근 요청 <span className="auto-count">{requests.length}</span>
                  </h4>
                  <div className="auto-table-wrap">
                    <table className="auto-table">
                      <colgroup>
                        <col />
                        <col className="col-status" />
                        <col className="col-result" />
                      </colgroup>
                      <thead>
                        <tr>
                          <th scope="col">컨셉 · 요청 시각</th>
                          <th scope="col" className="center">상태</th>
                          <th scope="col">결과</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(showAllRequests ? requests : requests.slice(0, REQUESTS_SHOWN)).map((r) => {
                          const st = REQUEST_STATUS[r.status] || { label: r.status };
                          const busy = r.status === 'pending' || r.status === 'claimed';
                          return (
                            <tr key={r.id}>
                              <td>
                                <span className="auto-ellipsis auto-cell-strong" title={keyLabel(r.key)}>
                                  {keyLabel(r.key)}
                                </span>
                                <span className="auto-cell-sub">
                                  {formatTime(r.createdAt)}
                                  {r.options && Object.keys(r.options).length > 0 && (
                                    <span title={describeOptions(r.options, tagLabelOf)}> · {describeOptions(r.options, tagLabelOf)}</span>
                                  )}
                                </span>
                              </td>
                              <td className="center">
                                <span className={`auto-pill is-${r.status}`}>
                                  {busy && <Loader2 size={11} className="animate-spin" />}
                                  {st.label}
                                </span>
                              </td>
                              <td>
                                {r.status === 'done' ? (
                                  <button type="button" className="auto-link" onClick={() => navigate('/curations?category=review')}>
                                    검토 대기에서 보기
                                  </button>
                                ) : r.status === 'failed' ? (
                                  <span className="auto-ellipsis auto-cell-error" title={r.reason || undefined}>
                                    {r.reason || '만들지 못했습니다'}
                                  </span>
                                ) : (
                                  <span className="auto-muted">
                                    {r.status === 'claimed' ? '발신자가 만드는 중' : '발신자가 곧 가져갑니다'}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {requests.length > REQUESTS_SHOWN && (
                    <button type="button" className="auto-more" onClick={() => setShowAllRequests((v) => !v)}>
                      {showAllRequests ? '접기' : `더 보기 (${requests.length - REQUESTS_SHOWN}건)`}
                    </button>
                  )}
                </div>
              )}
            </SectionCard>

            {/* 설정 카드 두 개: 넓은 화면에서는 나란히 두 칸 (설정 줄이 길어지지 않게) */}
            <div className="auto-columns">
            {/* ── 자동 발행 ── */}
            <SectionCard
              className={publishOff ? 'is-off' : ''}
              title="자동 발행"
              description={
                <span title="같은 컨셉은 3일 쉬고, 최근 2주 안에 쓴 곡은 뒤로 미룹니다. 받은 플레이리스트는 외부 피드에서 제목을 정해 게시합니다.">
                  매일 07:00에 새 플레이리스트를 만들어 승인 대기로 보냅니다.
                </span>
              }
              actions={
                <Checkbox
                  id="feed-publish-enabled"
                  label="켜기"
                  checked={Boolean(form.publishEnabled)}
                  onChange={(e) => update({ publishEnabled: e.target.checked })}
                />
              }
            >

              <div className="auto-settings">
                <SettingRow htmlFor="feed-publishPerDay" label="하루 발행 수" hint="1–10편" disabled={publishOff}>
                  <Input
                    id="feed-publishPerDay"
                    type="number"
                    size="sm"
                    min={1}
                    max={10}
                    step={1}
                    className="auto-num"
                    disabled={publishOff}
                    value={Number.isFinite(form.publishPerDay) ? form.publishPerDay : ''}
                    onChange={(e) => update({ publishPerDay: e.target.value === '' ? NaN : Number(e.target.value) })}
                  />
                </SettingRow>
                <SettingRow
                  htmlFor="feed-publish-explore"
                  label="후보 밖 조합도 섞기"
                  hint="곡이 충분한 태그 조합을 피드 발신자가 골라 섞습니다"
                  disabled={publishOff}
                >
                  <Checkbox
                    id="feed-publish-explore"
                    disabled={publishOff}
                    checked={Boolean(form.publishExplore)}
                    onChange={(e) => update({ publishExplore: e.target.checked })}
                  />
                </SettingRow>
              </div>

              <div className="auto-sub">
                <h4 className="auto-subhead">
                  후보 <span className="auto-count">{form.categories.length}</span>
                </h4>
                {form.categories.length === 0 ? (
                  <p className="auto-muted auto-empty">
                    {form.publishExplore ? '후보가 없으면 피드 발신자가 알아서 고릅니다.' : '후보를 추가하거나 섞기를 켜세요.'} 위에서
                    태그를 고르고 &lsquo;후보에 추가&rsquo;를 누르세요.
                  </p>
                ) : (
                  <div className="auto-table-wrap">
                    <table className="auto-table auto-candidates">
                      <colgroup>
                        <col className="col-order" />
                        <col />
                        <col className="col-title" />
                        <col className="col-actions" />
                      </colgroup>
                      <thead>
                        <tr>
                          <th scope="col" className="col-order">순서</th>
                          <th scope="col">컨셉</th>
                          <th scope="col">고정 제목</th>
                          <th scope="col" className="col-actions">관리</th>
                        </tr>
                      </thead>
                      <tbody>
                        {form.categories.map((c, i) => {
                          const entry = catalogByKey.get(c.key);
                          return (
                            <tr key={c.key}>
                              <td className="col-order auto-muted">{i + 1}</td>
                              <td>
                                <span className="auto-ellipsis auto-cell-strong" title={keyLabel(c.key)}>
                                  {keyLabel(c.key)}
                                </span>
                                <span
                                  className={`auto-cell-sub ${entry?.ready ? 'ready' : ''}`}
                                  title={entry ? catalogSummary(entry) : undefined}
                                >
                                  {entry ? catalogShort(entry) : '만들 때 확인'}
                                </span>
                              </td>
                              <td>
                                <Input
                                  id={`feed-cat-${c.key}`}
                                  size="sm"
                                  placeholder="제목 (선택)"
                                  title="비우면 게시할 때 정합니다"
                                  value={c.title || ''}
                                  maxLength={60}
                                  onChange={(e) => updateCategory(i, { title: e.target.value })}
                                  aria-label={`${keyLabel(c.key)} 고정 제목`}
                                />
                              </td>
                              <td className="col-actions">
                                <div className="auto-icon-actions">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={i === 0}
                                    onClick={() => moveCategory(i, -1)}
                                    title="위로"
                                    aria-label="위로"
                                    leadingIcon={<ArrowUp size={13} />}
                                  />
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={i === form.categories.length - 1}
                                    onClick={() => moveCategory(i, 1)}
                                    title="아래로"
                                    aria-label="아래로"
                                    leadingIcon={<ArrowDown size={13} />}
                                  />
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    onClick={() => removeCategory(i)}
                                    title="후보에서 빼기"
                                    aria-label="후보에서 빼기"
                                    leadingIcon={<Trash2 size={13} />}
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </SectionCard>

            {/* ── 받기 규칙 ── */}
            <SectionCard title="받기 규칙" description="만들기·자동 발행 모두에 적용됩니다.">
              <div className="auto-settings">
                <SettingRow htmlFor="feed-enabled" label="피드 받기" hint="끄면 만들기·자동 발행으로 오는 플레이리스트를 받지 않습니다">
                  <Checkbox id="feed-enabled" checked={form.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
                </SettingRow>
                <SettingRow htmlFor="feed-auto-publish" label="받자마자 게시" hint="끄면 외부 피드에서 제목을 정해 직접 게시합니다">
                  <Checkbox
                    id="feed-auto-publish"
                    checked={form.autoPublish}
                    onChange={(e) => update({ autoPublish: e.target.checked })}
                  />
                </SettingRow>
                <SettingRow htmlFor="feed-require-verified" label="확인된 곡만 받기" hint="음원 카탈로그에서 확인된 곡만 넣습니다">
                  <Checkbox
                    id="feed-require-verified"
                    checked={form.requireVerified}
                    onChange={(e) => update({ requireVerified: e.target.checked })}
                  />
                </SettingRow>
                {NUMBER_FIELDS.map((f) => (
                  <SettingRow key={f.name} htmlFor={`feed-${f.name}`} label={f.label} hint={f.hint}>
                    <Input
                      id={`feed-${f.name}`}
                      type="number"
                      size="sm"
                      className="auto-num"
                      min={f.min}
                      max={f.max}
                      step={1}
                      value={Number.isFinite(form[f.name]) ? form[f.name] : ''}
                      onChange={(e) => update({ [f.name]: e.target.value === '' ? NaN : Number(e.target.value) })}
                    />
                  </SettingRow>
                ))}
              </div>
            </SectionCard>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
