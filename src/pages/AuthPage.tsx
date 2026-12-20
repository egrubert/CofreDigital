import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { mapAuthErrorMessage, useAuth } from '../contexts/AuthContext';
import { formatCpfInput, isValidCpf, isValidEmail } from '../lib/validation';

type Tab = 'login' | 'register';

export function AuthPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab: Tab = searchParams.get('tab') === 'register' ? 'register' : 'login';
  const [tab, setTab] = useState<Tab>(initialTab);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [cpf, setCpf] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { firebaseUser, loginWithGoogle, loginWithEmail, registerWithEmail } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (firebaseUser) {
      navigate('/documents', { replace: true });
    }
  }, [firebaseUser, navigate]);

  const switchTab = (next: Tab) => {
    setTab(next);
    setError(null);
    setNotice(null);
    setSearchParams({ tab: next });
  };

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await loginWithGoogle();
      navigate('/documents');
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!isValidEmail(email)) {
      setError('Informe um endereço de e-mail válido.');
      return;
    }
    if (password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      if (tab === 'login') {
        await loginWithEmail(email, password);
        navigate('/documents');
      } else {
        if (!name.trim()) {
          setError('Informe seu nome completo.');
          setSubmitting(false);
          return;
        }
        if (!isValidCpf(cpf)) {
          setError('CPF inválido. Use o formato 000.000.000-00 ou deixe em branco.');
          setSubmitting(false);
          return;
        }
        await registerWithEmail({ name, email, password, cpf });
        setNotice(
          'Conta criada! Enviamos um link de confirmação para seu e-mail para liberar documentos compartilhados.',
        );
        navigate('/documents');
      }
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-6">
      <div className="bg-white border border-slate-200 rounded-lg p-7 sm:p-8">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-[#2c3e50]">
            {tab === 'login' ? 'Entrar no CofreOnline' : 'Criar sua conta'}
          </h1>
          <p className="text-sm text-[#52606d] mt-1">
            Acesse com sua conta Google ou e-mail e senha.
          </p>
        </div>

        {/* Seletor de abas funcional */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md mb-6" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'login'}
            onClick={() => switchTab('login')}
            className={`py-2 text-sm font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'login'
                ? 'bg-white text-[#2c3e50] shadow-xs'
                : 'text-slate-600 hover:text-[#2c3e50]'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'register'}
            onClick={() => switchTab('register')}
            className={`py-2 text-sm font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'register'
                ? 'bg-white text-[#2c3e50] shadow-xs'
                : 'text-slate-600 hover:text-[#2c3e50]'
            }`}
          >
            Criar conta
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 px-4 py-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
            {notice}
          </div>
        )}

        {/* Botão Google Sign-In */}
        <button
          type="button"
          onClick={handleGoogle}
          disabled={submitting}
          className="w-full py-2.5 px-4 mb-5 border border-slate-300 hover:bg-slate-50 rounded-md text-sm font-semibold text-[#1e293b] flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60 cursor-pointer"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          Continuar com Google
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="h-px bg-slate-200 flex-1" />
          <span className="text-xs text-slate-500">ou com e-mail e senha</span>
          <div className="h-px bg-slate-200 flex-1" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === 'register' && (
            <div>
              <label htmlFor="auth-name" className="block text-sm font-medium text-[#2c3e50] mb-1">
                Nome completo
              </label>
              <input
                id="auth-name"
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Maria Silva"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-[#2c3e50] mb-1">
              E-mail
            </label>
            <input
              id="auth-email"
              type="email"
              required
              maxLength={200}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@exemplo.com"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
            />
          </div>

          {tab === 'register' && (
            <div>
              <label htmlFor="auth-cpf" className="block text-sm font-medium text-[#2c3e50] mb-1">
                CPF <span className="text-slate-500 font-normal">(opcional)</span>
              </label>
              <input
                id="auth-cpf"
                type="text"
                value={cpf}
                onChange={(e) => setCpf(formatCpfInput(e.target.value))}
                placeholder="000.000.000-00"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md tabular-nums focus:border-[#2563eb] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-sm font-medium text-[#2c3e50] mb-1">
              Senha
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo de 6 caracteres"
                className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-[#2c3e50] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer"
          >
            {submitting
              ? 'Processando...'
              : tab === 'login'
                ? 'Entrar'
                : 'Criar minha conta'}
          </button>
        </form>
      </div>
    </div>
  );
}
