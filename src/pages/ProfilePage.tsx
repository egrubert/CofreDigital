import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';
import { formatCpfInput, isValidCpf } from '../lib/validation';

export function ProfilePage() {
  const { firebaseUser, profile, emailVerified, saveProfile, sendVerification, refreshAuthState } =
    useAuth();
  const [name, setName] = useState(profile?.name || '');
  const [cpf, setCpf] = useState(profile?.cpf || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setName(profile.name);
      setCpf(profile.cpf);
    }
  }, [profile]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!name.trim()) {
      setError('O nome não pode ficar em branco.');
      return;
    }
    if (!isValidCpf(cpf)) {
      setError('Informe um CPF válido (000.000.000-00) ou deixe em branco.');
      return;
    }
    setSaving(true);
    try {
      await saveProfile({ name, cpf });
      setFeedback('Perfil atualizado com sucesso.');
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#2c3e50]">Meu Perfil</h1>
        <p className="text-sm text-[#52606d] mt-1">
          Seus dados pessoais são privados e visíveis apenas na sua conta.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {error}
        </div>
      )}
      {feedback && (
        <div className="px-4 py-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
          {feedback}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 text-xs text-[#52606d] flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>E-mail: {firebaseUser?.email}</span>
          <span aria-hidden="true">·</span>
          <span>
            Login: {profile?.authProvider === 'google' ? 'Conta Google' : 'E-mail e senha'}
          </span>
          <span aria-hidden="true">·</span>
          <span className={emailVerified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
            {emailVerified ? 'E-mail confirmado' : 'Aguardando confirmação'}
          </span>
        </div>

        {!emailVerified && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  await sendVerification();
                  setFeedback('Link de confirmação enviado para seu e-mail.');
                } catch {
                  setError('Aguarde alguns instantes antes de reenviar.');
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold text-[#2c3e50] border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              Reenviar e-mail de confirmação
            </button>
            <button
              type="button"
              onClick={() => void refreshAuthState()}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#2c3e50] hover:bg-[#1f2d3b] rounded cursor-pointer"
            >
              Verificar status
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="profile-name" className="block text-sm font-medium text-[#2c3e50] mb-1">
              Nome completo
            </label>
            <input
              id="profile-name"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="profile-cpf" className="block text-sm font-medium text-[#2c3e50] mb-1">
              CPF <span className="text-slate-500 font-normal">(opcional)</span>
            </label>
            <input
              id="profile-cpf"
              type="text"
              value={cpf}
              onChange={(e) => setCpf(formatCpfInput(e.target.value))}
              placeholder="000.000.000-00"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md tabular-nums focus:border-[#2563eb] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Salvando...' : 'Salvar alterações'}
          </button>
        </form>
      </div>
    </div>
  );
}
