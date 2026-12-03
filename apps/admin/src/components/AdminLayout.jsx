import { useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Button, Input, Logo } from './ui';
import AdminHeader from './AdminHeader';
import AdminSidebar from './AdminSidebar';
import AdminRightSidebar from './AdminRightSidebar';
import PageLoading from './PageLoading';
import useSpinDelay from '../hooks/useSpinDelay';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './AdminSidebar.css';
import './AdminLayout.css';

export default function AdminLayout({
  children,
  pageTitle,
  breadcrumbs,
  headerActions,
  activeTab: activeTabProp,
  onTabChange,
  // true면 본문이 화면 높이에 맞춰지고 페이지 대신 안쪽 패널이 스크롤된다 (편집 화면)
  fill = false,
  // true면 본문 대신 공용 로딩 표시를 본문 영역 가운데에 둔다 (페이지 전체를 처음 불러올 때)
  loading = false,
  loadingMessage = '',
}) {
  const { isLoggedIn, login, isRightSidebarOpen } = useAdmin();
  const { showErrorToast, showSuccessToast } = useToast();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [keyInput, setKeyInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  // 빠른 로딩에서는 스피너 없이 바로 본문을 그리고, 한 번 뜬 스피너는 잠깐 유지한다 (hooks/useSpinDelay.js)
  const showLoader = useSpinDelay(loading);
  const isHolding = loading || showLoader;

  // 탭 자동 계산
  const categoryParam = searchParams.get('category');
  const currentTab = activeTabProp || (location.pathname === '/' ? 'dashboard' : (categoryParam || 'all'));

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!keyInput.trim()) return;

    setIsVerifying(true);
    setAuthError('');

    try {
      const res = await login(keyInput);
      if (!res.success) {
        setAuthError(res.message || '인증에 실패했습니다.');
        showErrorToast(res.message || '인증 실패', '로그인 오류');
      } else {
        showSuccessToast('관리자로 성공적으로 로그인했습니다.', '로그인 성공');
      }
    } catch (err) {
      setAuthError('서버 연결 실패: API 서버가 실행 중인지 확인하세요.');
      showErrorToast('서버 연결에 실패했습니다.');
    } finally {
      setIsVerifying(false);
    }
  };

  // ── 미인증 가드 화면 ──
  if (!isLoggedIn) {
    return (
      <div className="admin-container">
        <div className="admin-login-wrapper">
          <div className="admin-login-card">
            <div className="admin-login-header">
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.75rem' }}>
                <Logo iconSize={36} titleSize="2.5rem" showSubtitle onClick={() => {}} />
              </div>
            </div>
            <form onSubmit={handleLogin} className="admin-login-form">
              <Input
                type="password"
                label="Admin API Key"
                placeholder="환경변수에 설정된 ADMIN_API_KEY"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                error={authError}
                autoFocus
              />
              <Button
                type="submit"
                variant="primary"
                loading={isVerifying}
                style={{ width: '100%', marginTop: '0.5rem' }}
              >
                관리자 로그인하기
              </Button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`admin-layout-container ${isRightSidebarOpen ? 'has-right-sidebar' : ''}`}>
      <AdminSidebar
        activeTab={currentTab}
        onTabChange={onTabChange}
      />
      <div className={`admin-content-area scrollbar-none ${fill ? 'is-fill' : ''}`}>
        <AdminHeader pageTitle={pageTitle} breadcrumbs={breadcrumbs}>
          {headerActions}
        </AdminHeader>

        <main className={`admin-main ${fill ? 'is-fill' : ''} ${isHolding ? 'is-loading' : ''}`}>
          {isHolding ? <PageLoading variant="page" message={loadingMessage} visible={showLoader} /> : children}
        </main>
      </div>
      <AdminRightSidebar />
    </div>
  );
}
