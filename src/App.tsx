import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DocumentDetailPage } from './pages/DocumentDetailPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { EditorPage } from './pages/EditorPage';
import { HomePage } from './pages/HomePage';
import { ProfilePage } from './pages/ProfilePage';

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { firebaseUser, authReady } = useAuth();
  if (!authReady) {
    return (
      <div className="py-16 text-center text-sm text-[#52606d]">Carregando sua sessão...</div>
    );
  }
  if (!firebaseUser) {
    return <Navigate to="/auth?tab=login" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { firebaseUser, isAdmin, authReady } = useAuth();
  if (!authReady) {
    return (
      <div className="py-16 text-center text-sm text-[#52606d]">Verificando permissões...</div>
    );
  }
  if (!firebaseUser) {
    return <Navigate to="/auth?tab=login" replace />;
  }
  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-lg mx-auto my-8">
        <h1 className="text-xl font-bold text-[#2c3e50] mb-2">Acesso restrito</h1>
        <p className="text-sm text-[#52606d] mb-6">
          Esta área é exclusiva para administradores autorizados do CofreOnline.
        </p>
        <Link
          to="/documents"
          className="inline-block px-5 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md"
        >
          Voltar para Meus Documentos
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}

function NotFoundPage() {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-10 text-center max-w-lg mx-auto my-8">
      <h1 className="text-2xl font-bold text-[#2c3e50] mb-2">Página não encontrada</h1>
      <p className="text-sm text-[#52606d] mb-6">
        O endereço que você procurou não existe ou foi movido.
      </p>
      <Link
        to="/"
        className="inline-block px-5 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md"
      >
        Voltar para o início
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Layout>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/auth" element={<AuthPage />} />
              <Route
                path="/documents"
                element={
                  <ProtectedRoute>
                    <DocumentsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents/:id"
                element={
                  <ProtectedRoute>
                    <DocumentDetailPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/editor"
                element={
                  <ProtectedRoute>
                    <EditorPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/profile"
                element={
                  <ProtectedRoute>
                    <ProfilePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <AdminRoute>
                    <AdminPage />
                  </AdminRoute>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
