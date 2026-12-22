import { Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import DashboardPage from './pages/DashboardPage';
import PlaylistsPage from './pages/PlaylistsPage';
import SearchRankingPage from './pages/SearchRankingPage';
import UsersPage from './pages/UsersPage';
import RecommendationPage from './pages/RecommendationPage';
import AutomationPage from './pages/AutomationPage';
import AdminPlaylistEditor from './pages/AdminPlaylistEditor';
import { AdminProvider } from './context/AdminContext';
import { ToastProvider } from './context/ToastContext';
import AdminToastContainer from './components/AdminToastContainer';

/** 예전 큐레이션 관리 주소(/curations?category=…)로 들어오면 새 화면으로 보낸다 */
function LegacyCurationsRedirect() {
  const [searchParams] = useSearchParams();
  const tab = { review: 'review', feed: 'review', genre: 'genre' }[searchParams.get('category')] || 'shared';
  return <Navigate to={`/playlists?tab=${tab}`} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AdminProvider>
        <AdminToastContainer />
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/playlists" element={<PlaylistsPage />} />
          <Route path="/curations" element={<LegacyCurationsRedirect />} />
          <Route path="/search-ranking" element={<SearchRankingPage />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/recommendation" element={<RecommendationPage />} />
          <Route path="/automation" element={<AutomationPage />} />
          <Route path="/playlist/new" element={<AdminPlaylistEditor />} />
          <Route path="/playlist/:id" element={<AdminPlaylistEditor />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AdminProvider>
    </ToastProvider>
  );
}

