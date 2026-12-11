import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminApp } from './pages/Admin/AdminApp';
import { LoginPage } from './pages/Login/LoginPage';
import { PortalApp } from './pages/Portal/PortalApp';
import { PrivacyPage } from './pages/Privacy/PrivacyPage';
import { PublicSearch } from './pages/PublicSearch/PublicSearch';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<PublicSearch />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin" element={<AdminApp />} />
        <Route path="/portal" element={<PortalApp />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
