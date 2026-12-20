import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function Layout({ children }: { children: ReactNode }) {
  const { firebaseUser, profile, isAdmin, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const isActive = (path: string) =>
    path === '/'
      ? location.pathname === '/'
      : location.pathname.startsWith(path);

  return (
    <div className="min-h-screen flex flex-col bg-[#f5f5f5] text-[#1e293b]">
      {/* Barra superior mantendo a identidade escura (#2c3e50) do CofreOnline */}
      <header className="bg-[#2c3e50] text-white sticky top-0 z-40">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            CofreOnline
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-200">
            <Link
              to="/"
              className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                isActive('/') ? 'text-white underline underline-offset-4' : ''
              }`}
            >
              Início
            </Link>
            {firebaseUser && (
              <>
                <Link
                  to="/documents"
                  className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                    isActive('/documents') ? 'text-white underline underline-offset-4' : ''
                  }`}
                >
                  Documentos
                </Link>
                <Link
                  to="/editor"
                  className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                    isActive('/editor') ? 'text-white underline underline-offset-4' : ''
                  }`}
                >
                  Editor
                </Link>
                <Link
                  to="/profile"
                  className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                    isActive('/profile') ? 'text-white underline underline-offset-4' : ''
                  }`}
                >
                  Perfil
                </Link>
                {isAdmin && (
                  <Link
                    to="/admin"
                    className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
                      isActive('/admin') ? 'text-white underline underline-offset-4' : ''
                    }`}
                  >
                    Admin
                  </Link>
                )}
              </>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {firebaseUser ? (
              <>
                <span className="hidden sm:inline text-sm text-slate-200 truncate max-w-[160px]">
                  {profile?.name || firebaseUser.displayName || firebaseUser.email}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white border border-slate-500 hover:bg-[#1f2d3b] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sair
                </button>
              </>
            ) : (
              <Link
                to="/auth"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Entrar
              </Link>
            )}
          </div>
        </div>

        {/* Navegação secundária compacta apenas em mobile autenticado */}
        {firebaseUser && (
          <nav className="md:hidden border-t border-slate-600/60 px-4 py-2 flex items-center gap-5 overflow-x-auto text-xs font-medium text-slate-200">
            <Link to="/" className="whitespace-nowrap shrink-0 hover:text-white">
              Início
            </Link>
            <Link to="/documents" className="whitespace-nowrap shrink-0 hover:text-white">
              Documentos
            </Link>
            <Link to="/editor" className="whitespace-nowrap shrink-0 hover:text-white">
              Editor
            </Link>
            <Link to="/profile" className="whitespace-nowrap shrink-0 hover:text-white">
              Perfil
            </Link>
            {isAdmin && (
              <Link to="/admin" className="whitespace-nowrap shrink-0 hover:text-white">
                Admin
              </Link>
            )}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-8">
        {children}
      </main>

      <footer className="bg-[#2c3e50] text-slate-300 mt-auto">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <span>© 2026 CofreOnline — Todos os direitos reservados</span>
          <span>Guarda segura e acesso condicional a documentos</span>
        </div>
      </footer>
    </div>
  );
}
