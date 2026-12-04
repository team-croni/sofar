# sofar Design System Reference

이 문서는 `sofar` 프로젝트의 디자인 시스템 명세서입니다. 코딩 에이전트(AI)와 개발자들이 일관된 브랜드 아이덴티티와 UI 패턴을 유지하며 개발할 수 있도록 설계되었습니다.

---

## 1. Design Tokens (디자인 토큰)

디자인 토큰은 모든 컴포넌트의 스타일링 기준이 되며, `packages/ui/src/styles/variables.css` 파일에 정의되어 있습니다. 반드시 하드코딩된 색상 대신 아래의 CSS 변수를 사용하세요.

### 1.1 Brand & Semantic Colors (브랜드 및 의미적 색상)

| 변수명 | 값 / 설명 | 용도 |
| :--- | :--- | :--- |
| `--bg-cozy` | `#121212` | 메인 앱의 배경색 (안정감 있는 차분한 파란 끼 빠진 딥 차콜 그레이) |
| `--primary-warm` | `#d4a373` | 브랜드 시그니처 컬러 (진행 바, 하이라이트 등에 사용되는 포인트 웜 베이지) |
| `--primary-warm-hover`| `#e2b384` | 시그니처 컬러 호버 상태 |
| `--success` | `#81c784` | 성공, 승인, 완료, "만들 수 있음" 상태 |
| `--warning` | `#ffb74d` | 경고 (실패는 아니지만 주의가 필요한 상태, 예: "곡이 부족할 수 있음") |
| `--error` | `#e57373` | 에러, 실패, 탈퇴 상태 |
| `--primary-warm-rgb` · `--success-rgb` · `--warning-rgb` · `--error-rgb` | `212, 163, 115` 등 | 투명도를 섞을 때: `rgba(var(--primary-warm-rgb), 0.15)`. 색값(`rgba(212, 163, 115, …)`)을 직접 적지 않는다 |

### 1.2 Layout & Translucent Backgrounds (레이아웃 및 반투명 배경)

| 변수명 | 값 / 설명 | 용도 |
| :--- | :--- | :--- |
| `--bg-card` | `var(--bg-popover)` (`rgba(22, 20, 21, 1)`) | 카드 및 패널 배경 (불투명한 딥 그레이) |
| `--bg-card-hover` | `rgba(31, 30, 31, 0.94)` | 카드 호버 배경 |
| `--bg-input` | `rgba(20, 20, 20, 0.6)` | 폼 입력 요소의 내장 배경 |
| `--overlay-bg` | `rgba(0, 0, 0, 0.7)` | 모달 백드롭/딤드 레이어 배경 |

### 1.3 Borders (경계선)

| 변수명 | 값 / 설명 | 용도 |
| :--- | :--- | :--- |
| `--border-cozy` | `rgba(255, 255, 255, 0.06)` | 기본 테두리선 (세련되고 은은한 뉴트럴 화이트 반투명) |
| `--border-cozy-hover` | `rgba(255, 255, 255, 0.12)` | 호버 시 테두리선 |
| `--border-active` | `rgba(255, 255, 255, 0.24)` | 포커스 및 활성화(선택) 상태 테두리선. 포커스 윤곽선, 선택된 칩·항목 테두리에 쓴다 |

* **스켈레톤(로딩 자리)에는 테두리를 그리지 않는다.** 카드 커버 선, 카드 테두리, 행 구분선 모두 투명하게 두고 은은한 면(shimmer)으로만 모양을 보여 준다. 자리 크기가 실제 요소와 같도록 선 두께는 투명으로 남긴다.

### 1.4 Typography & Motion (타이포그래피 및 모션)

* **Font Family**: `--font-sans: 'Outfit', 'Noto Sans KR', sans-serif;` (매끈하고 모던한 산세리프 형태)
* **목록(섹션) 제목**: `--section-title-size: 1.125rem` (18px). '뜨고 있는 음악', '플레이리스트' 같은 머리글.
* **목록 아이템 제목**: `--list-item-title-size: 0.8125rem` (13px). 두 줄까지 보일 때는 단어 단위가 아니라 글자 단위로 줄을 바꿔 줄 끝 빈칸을 줄인다. 곡 카드·플레이리스트 카드·순위 행·곡 행의 제목에 같이 쓴다. 아티스트·만든 사람 같은 보조 줄은 0.7–0.75rem.
* **Transitions**:
  * `--transition-smooth: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);` (패널 및 주요 카드 이동/전환용)
  * `--transition-fast: all 0.1s ease;` (버튼, 링크, 입력창 등의 빠른 상태 전환용 - 반응 속도를 100ms로 높여 쾌적한 피드백 제공)
* **등장 모션 (웹 홈과 어드민 공통 값)**:
  * `pageEnterUp`: 아래에서 12px 떠오르며 흐림(4px)이 걷힌다. `--page-enter-dur: 0.52s`, `--page-enter-ease: cubic-bezier(0.22, 1, 0.36, 1)`, fill-mode는 `backwards`.
  * 목록 항목은 `--enter-item-dur: 0.42s`로 위에서부터 하나씩 나타나고, 항목마다 28ms씩 늦게(첫 항목 60ms) 시작한다. 10번째부터는 지연을 묶는다.
  * `prefers-reduced-motion: reduce`에서는 등장 모션을 끈다. 진행 중임을 알리는 스피너는 남긴다.
* **어드민 로딩 표시와 모션** (`apps/admin/src/styles/motion.css`, `apps/admin/src/components/PageLoading.jsx`):
  * 로딩은 공용 `PageLoading`만 쓴다. 스피너(22px, 0.9초 1회전)와 그 아래 문구 한 줄을, 불러올 콘텐츠가 들어갈 영역의 가운데에 둔다. 문구는 "~를 불러오고 있습니다"처럼 쓴다.
  * 페이지 전체를 처음 불러올 때는 `AdminLayout`의 `loading`/`loadingMessage`를 쓴다 (헤더 아래 본문 영역 가운데). 목록·표 카드만 불러올 때는 `<PageLoading />`(최소 높이 320px), 모달·오른쪽 패널은 `variant="compact"`(최소 높이 160px).
  * 짧은 로딩이 깜빡이지 않게 로딩 표시는 150ms 뒤에 나타난다.
  * 본문(`.admin-main`)의 바로 아래 요소는 `pageEnterUp`으로 나타나고, 표의 행(`tbody > tr`)과 `.admin-stagger`의 자식은 순차 지연으로 나타난다. 버튼 안 스피너는 `.animate-spin`을 쓴다.

---

## 2. Common UI Components (공통 UI 컴포넌트)

공통 UI 컴포넌트는 공유 패키지 `@sofar/ui`(`packages/ui/src/`)에 있고, 각 앱은 `components/ui/index.js`에서 다시 내보내 Barrel Export로 일괄 임포트합니다. (웹 앱 전용 컴포넌트는 `apps/web/src/components/ui/`.)

```javascript
import { Button, Input, Modal, Card, Avatar, Badge } from '../components/ui';
```

### 2.1 Card (카드 / 컨테이너)
* **설명**: 글래스모피즘(Glassmorphism)과 블러 필터가 완벽하게 적용된 기본 컴포넌트 프레임입니다.
* **사용**:
  ```jsx
  <Card hoverable className="my-card">컨텐츠</Card>
  ```

### 2.2 Button (버튼)
* **설명**: 크기(sm, md, lg), 스타일 변형(primary, secondary, danger, ghost), 로딩 상태 및 아이콘 배치를 지원합니다.
* **사용**:
  ```jsx
  <Button variant="primary" loading={isLoading} onClick={handleClick}>
    확인
  </Button>
  ```

### 2.3 Input (입력창)
* **설명**: 레이블, 안내 메시지, 에러 메시지 처리가 통합되어 있으며 비밀번호 가시성 토글 기능(Eye icon)이 내장되어 있습니다.
* **사용**:
  ```jsx
  <Input
    type="email"
    label="이메일 주소"
    error={errorMsg}
    placeholder="your@email.com"
    value={email}
    onChange={e => setEmail(e.target.value)}
  />
  ```

### 2.4 Modal (모달 / 다이얼로그)
* **설명**: 모달 백드롭 오버레이가 포함되어 있으며 애니메이션 페이드인/아웃을 처리하고 제목, 설명, 풋터 액션을 배치할 수 있는 유연한 컴포넌트입니다.
* **사용**:
  ```jsx
  <Modal isOpen={isOpen} title="회원 탈퇴" onClose={handleClose}>
    <p>정말 탈퇴하시겠습니까?</p>
    <div className="modal-btn-row">
      <Button variant="secondary" onClick={handleClose}>취소</Button>
      <Button variant="danger" onClick={handleConfirm}>탈퇴</Button>
    </div>
  </Modal>
  ```

### 2.5 Avatar (아바타)
* **설명**: 구글 계정 프로필 이미지와 같이 외부 이미지 URL을 바인딩하고, 이미지가 없을 시 사용자의 이름 첫 글자를 플레이스홀더로 정렬해 줍니다.
* **사용**:
  ```jsx
  <Avatar src={user.avatarUrl} name={user.displayName} size={28} />
  ```

### 2.6 Badge (뱃지 / 태그)
* **설명**: 상태 표시기 또는 라벨 등에 작게 노출할 수 있는 컴포넌트입니다.
* **사용**:
  ```jsx
  <Badge variant="success">Active</Badge>
  ```

### 2.7 KpiCard (관리 화면 상단 지표 카드)
* **설명**: 관리 화면 맨 위에 나란히 두는 지표 카드입니다. 지표명, 큰 값, 아래 설명, 상태 뱃지, 오른쪽 위 아이콘으로 구성됩니다.
* **사용**:
  ```jsx
  <KpiCard label="자동 발행" value="하루 2편" subText="매일 07:00 · 후보 1개" tagText="켜짐" tagVariant="success" topRight={<CalendarClock size={18} />} />
  ```

### 2.8 SectionCard (관리 화면 섹션 카드)
* **설명**: 관리 화면의 섹션 컨테이너입니다. 제목·한 줄 설명·오른쪽 컨트롤(토글, 버튼)을 담은 헤더 아래에 **카드 양 끝까지 닿는 선**을 두어, 본문 안쪽의 줄 구분선(양쪽 여백 있음)과 구별합니다. 모서리 12px, 안쪽 여백 16px/18px.
* **사용**:
  ```jsx
  <SectionCard title="자동 발행" description="매일 07:00에 새 플레이리스트를 만들어 보냅니다." actions={<Checkbox id="on" label="켜기" />}>
    {/* 설정 줄, 표 등 */}
  </SectionCard>
  ```
* **적용 범위**: 자동화 설정, 추천 성과. 새 관리 화면도 섹션 카드는 이 컴포넌트를 씁니다. (대시보드 카드는 아직 별도 스타일)

---

## 3. UI/UX 구현 규칙 (UI/UX Best Practices)

1. **Focus Outline**: 모든 포커스 가능한 컴포넌트(`input`, `button`)는 포커스 시 브라우저 기본 outline을 해제하는 대신 `--border-active` 또는 그에 상당하는 포커스 링을 제공해야 합니다. 포커스에는 `--primary-warm`이나 색 있는 번짐 그림자를 쓰지 않습니다 (공용 `Input`·`Select`·`Checkbox`·`Radio` 포함).
2. **Hover Feedback**: 마우스 호버 시에는 투명도(`opacity`) 또는 배경색(`background-color`)의 보간을 활용하여 부드러운 피드백을 전달하되, 버튼이 위로 뜨거나 움직이는 느낌을 주는 `transform: translateY`와 같은 물리적 변형 효과는 사용하지 않습니다. 모든 상호작용은 일평면(Flat) 상에서 깔끔한 비주얼 변화 위주로 처리합니다.
3. **Accessibility (a11y)**: 아이콘 단독 버튼의 경우 `aria-label` 또는 `title`을 부여하여 스크린 리더 환경을 고려합니다.
4. **No-Glow Policy (발광 효과 배제)**: 인위적인 AI 느낌이나 네온 테크 스타일을 배제하기 위해, 모든 컴포넌트 및 호버 상태에서 발광 효과(컬러풀한 `box-shadow` 네온 그림자 등)를 사용하지 마십시오. 대신 명확하고 차분한 테두리선(`border`), 투명 배경 채우기 및 플랫/솔리드 형태의 음영만 제한적으로 활용합니다.
5. **Warm Point Accent Only (웜 톤 포인트 활용 최소화)**: UI의 심미적 밸런스를 지키기 위해 카드 배경이나 기본 테두리 등에는 웜 브라운/베이지 컬러의 사용을 자제하고 차분한 다크 뉴트럴 톤을 적용합니다. 브랜드 시그니처 컬러인 `--primary-warm`은 오직 핵심 컨트롤 버튼, 진행률 트랙(Progress Bar), 현재 재생 중인 텍스트/가사 하이라이팅 등 시선 집중이 집중적으로 필요한 포인트 영역에만 최소한으로 한정하여 활용합니다.
6. **Korean Line Breaking (한글 줄바꿈)**: 한글 문장은 `word-break: keep-all`로 단어 중간에서 끊기지 않게 하고, 버튼·뱃지·칩·체크박스 라벨은 한 줄을 유지하며(`white-space: nowrap`), 긴 이름은 줄바꿈 대신 말줄임(`…`)으로 자릅니다.
7. **Admin Layout Patterns (관리 화면 배치)**: 설정은 "한 줄에 설정 하나"(이름·설명 왼쪽, 컨트롤 오른쪽, 숫자 칸은 고정 폭·가운데 정렬), 기록·목록은 머리줄이 있는 간단한 표로 보여 줍니다. 상태에 따라 칸 폭이 바뀌지 않도록 칸 폭을 고정하고, 빈 칸 대신 상태에 맞는 안내를 채웁니다.
8. **State Colors (상태 색)**: 완료·가능은 `--success`, 진행 중은 중립(`--text-primary` + `--border-active`), 경고는 `--warning`, 실패는 `--error`. 선택된 칩·항목은 `--border-active` 테두리와 옅은 흰 배경으로 표시하고, `--primary-warm`은 핵심 버튼·진행 바·재생 강조·현재 위치(선택된 탭) 같은 포인트에만 씁니다.
