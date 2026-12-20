import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Save, Shield, Trash2, UserPlus } from 'lucide-react';
import { BOOTSTRAPPED_ADMIN_EMAIL, useAuth } from '../contexts/AuthContext';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';
import {
  DEFAULT_FREE_TIER_CONFIG,
  FIREBASE_FREE_LIMITS,
  getDailyUsage,
  getFreeTierConfig,
  getGlobalUsage,
  getPacificDateKey,
  listRecentDailyUsage,
  recalculateGlobalUsageFromDocuments,
  saveFreeTierConfig,
} from '../lib/quotaService';
import {
  actionLabel,
  formatDateTime,
  formatFileSize,
  ruleStatusLabel,
  ruleTypeLabel,
} from '../lib/validation';
import {
  adminDeleteDocument,
  getAdminOverviewStats,
  linkAdminAccount,
  listAdminActivityLogs,
  listAdminDocuments,
  listAdminUsers,
  listAllAdmins,
  removeAdminAccount,
} from '../lib/vaultService';
import type {
  ActivityLog,
  AdminAccount,
  DailyUsage,
  FreeTierConfig,
  GlobalUsage,
  UserProfile,
  VaultDocument,
} from '../types/vault';

type AdminTab = 'users' | 'documents' | 'quotas' | 'admins' | 'logs';

export function AdminPage() {
  const { firebaseUser, profile, isBootstrappedAdmin, refreshAuthState } = useAuth();
  const [tab, setTab] = useState<AdminTab>('users');
  const [stats, setStats] = useState({
    usersCount: 0,
    documentsCount: 0,
    sharesCount: 0,
    approvalsCount: 0,
  });
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [documents, setDocuments] = useState<VaultDocument[]>([]);
  const [admins, setAdmins] = useState<AdminAccount[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [newAdminUid, setNewAdminUid] = useState('');
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);

  // Cotas gratuitas
  const [quotaConfig, setQuotaConfig] = useState<FreeTierConfig>(DEFAULT_FREE_TIER_CONFIG);
  const [globalUsage, setGlobalUsage] = useState<GlobalUsage>({
    totalStorageBytes: 0,
    totalDocuments: 0,
  });
  const [todayUsage, setTodayUsage] = useState<DailyUsage>({
    dateKey: getPacificDateKey(),
    readsCount: 0,
    writesCount: 0,
    uploadsCount: 0,
  });
  const [dailyHistory, setDailyHistory] = useState<DailyUsage[]>([]);

  // Campos editáveis da política do plano gratuito
  const [maxFileSizeKb, setMaxFileSizeKb] = useState(
    Math.round(DEFAULT_FREE_TIER_CONFIG.maxFileSizeBytes / 1024),
  );
  const [maxDocsPerUser, setMaxDocsPerUser] = useState(DEFAULT_FREE_TIER_CONFIG.maxDocsPerUser);
  const [maxBytesPerUserMb, setMaxBytesPerUserMb] = useState(
    Number((DEFAULT_FREE_TIER_CONFIG.maxBytesPerUser / (1024 * 1024)).toFixed(1)),
  );
  const [maxGlobalBytesMb, setMaxGlobalBytesMb] = useState(
    Math.round(DEFAULT_FREE_TIER_CONFIG.maxGlobalBytes / (1024 * 1024)),
  );
  const [dailyReadSoftCap, setDailyReadSoftCap] = useState(
    DEFAULT_FREE_TIER_CONFIG.dailyReadSoftCap,
  );
  const [dailyWriteSoftCap, setDailyWriteSoftCap] = useState(
    DEFAULT_FREE_TIER_CONFIG.dailyWriteSoftCap,
  );
  const [protectionEnabled, setProtectionEnabled] = useState(
    DEFAULT_FREE_TIER_CONFIG.protectionEnabled,
  );

  const applyConfigToForm = (cfg: FreeTierConfig) => {
    setQuotaConfig(cfg);
    setMaxFileSizeKb(Math.round(cfg.maxFileSizeBytes / 1024));
    setMaxDocsPerUser(cfg.maxDocsPerUser);
    setMaxBytesPerUserMb(Number((cfg.maxBytesPerUser / (1024 * 1024)).toFixed(1)));
    setMaxGlobalBytesMb(Math.round(cfg.maxGlobalBytes / (1024 * 1024)));
    setDailyReadSoftCap(cfg.dailyReadSoftCap);
    setDailyWriteSoftCap(cfg.dailyWriteSoftCap);
    setProtectionEnabled(cfg.protectionEnabled);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, u, d, a, l, cfg, gUsage, tUsage, history] = await Promise.all([
        getAdminOverviewStats(),
        listAdminUsers(),
        listAdminDocuments(),
        listAllAdmins(),
        listAdminActivityLogs(),
        getFreeTierConfig(true),
        getGlobalUsage(),
        getDailyUsage(),
        listRecentDailyUsage(7).catch(() => [] as DailyUsage[]),
      ]);
      setStats(s);
      setUsers(u);
      setDocuments(d);
      setAdmins(a);
      setLogs(l);
      applyConfigToForm(cfg);
      setGlobalUsage(gUsage);
      setTodayUsage(tUsage);
      setDailyHistory(history);
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const currentUserLinked = Boolean(
    firebaseUser && admins.some((a) => a.uid === firebaseUser.uid),
  );

  const handleLinkMyself = async () => {
    if (!firebaseUser) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await linkAdminAccount({
        uid: firebaseUser.uid,
        email: firebaseUser.email || BOOTSTRAPPED_ADMIN_EMAIL,
        name: profile?.name || firebaseUser.displayName || 'Administrador',
      });
      setFeedback('Sua conta foi vinculada com sucesso na coleção de administradores.');
      await refreshAuthState();
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddAdmin = async (e: FormEvent) => {
    e.preventDefault();
    const targetUser = users.find((u) => u.uid === newAdminUid.trim());
    if (!targetUser) {
      setError('Selecione um usuário cadastrado válido.');
      return;
    }
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await linkAdminAccount({
        uid: targetUser.uid,
        email: targetUser.email,
        name: targetUser.name,
      });
      setNewAdminUid('');
      setFeedback(`${targetUser.email} adicionado como administrador.`);
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAdmin = async (admin: AdminAccount) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await removeAdminAccount(admin.uid);
      setFeedback(`Privilégio de administrador removido de ${admin.email}.`);
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminDeleteDocument(docId);
      setConfirmDeleteDocId(null);
      setFeedback('Documento removido pela moderação.');
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuotaPolicy = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await saveFreeTierConfig({
        maxFileSizeBytes: maxFileSizeKb * 1024,
        maxDocsPerUser,
        maxBytesPerUser: Math.round(maxBytesPerUserMb * 1024 * 1024),
        maxGlobalBytes: Math.round(maxGlobalBytesMb * 1024 * 1024),
        dailyReadSoftCap,
        dailyWriteSoftCap,
        protectionEnabled,
      });
      setFeedback('Política de cotas gratuitas atualizada e aplicada imediatamente.');
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRecalculateUsage = async () => {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const result = await recalculateGlobalUsageFromDocuments();
      setFeedback(
        `Uso real recalculado: ${result.totalDocuments} documento(s), ${formatFileSize(result.totalStorageBytes)} distribuídos em ${result.affectedUsers} conta(s).`,
      );
      await loadAll();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const percentOf = (current: number, total: number) =>
    total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;

  const progressColor = (pct: number) =>
    pct >= 95 ? 'bg-red-600' : pct >= 75 ? 'bg-amber-500' : 'bg-[#2563eb]';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#2c3e50]">
            Painel Administrativo
          </h1>
          <p className="text-sm text-[#52606d] mt-1">
            Visão geral do CofreOnline. Conteúdos privados dos documentos permanecem protegidos
            e acessíveis apenas ao titular e destinatários autorizados.
          </p>
        </div>

        {isBootstrappedAdmin && !currentUserLinked && (
          <button
            type="button"
            onClick={handleLinkMyself}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <Shield className="w-4 h-4" aria-hidden="true" />
            Vincular minha conta ({BOOTSTRAPPED_ADMIN_EMAIL})
          </button>
        )}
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

      {/* Métricas reais do Firestore */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Usuários', value: stats.usersCount },
          { label: 'Documentos', value: stats.documentsCount },
          { label: 'Compartilhamentos', value: stats.sharesCount },
          { label: 'Aprovações', value: stats.approvalsCount },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-[#52606d]">{item.label}</div>
            <div className="text-2xl font-bold text-[#2c3e50] mt-1 tabular-nums">
              {loading ? '—' : item.value.toLocaleString('pt-BR')}
            </div>
          </div>
        ))}
      </div>

      {/* Abas */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'users', label: `Usuários (${users.length})` },
            { id: 'documents', label: `Documentos (${documents.length})` },
            { id: 'quotas', label: 'Cotas Gratuitas' },
            { id: 'admins', label: `Administradores (${admins.length})` },
            { id: 'logs', label: `Atividades (${logs.length})` },
          ] as { id: AdminTab; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
              tab === item.id
                ? 'bg-white text-[#2c3e50] shadow-xs'
                : 'text-slate-600 hover:text-[#2c3e50]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Conteúdo das Abas */}
      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-[#52606d]">
              <tr>
                <th className="px-5 py-3 font-semibold">Nome</th>
                <th className="px-5 py-3 font-semibold">E-mail</th>
                <th className="px-5 py-3 font-semibold">CPF</th>
                <th className="px-5 py-3 font-semibold">Login</th>
                <th className="px-5 py-3 font-semibold">Cadastro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u) => (
                <tr key={u.uid} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-semibold text-[#2c3e50]">{u.name}</td>
                  <td className="px-5 py-3 text-[#52606d]">{u.email}</td>
                  <td className="px-5 py-3 text-[#52606d] tabular-nums">{u.cpf || '—'}</td>
                  <td className="px-5 py-3 text-[#52606d]">
                    {u.authProvider === 'google' ? 'Google' : 'E-mail/senha'}
                  </td>
                  <td className="px-5 py-3 text-[#52606d] tabular-nums whitespace-nowrap">
                    {formatDateTime(u.createdAt)}
                  </td>
                </tr>
              ))}
              {!loading && users.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#52606d]">
                    Nenhum usuário cadastrado ainda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'documents' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-[#52606d]">
              <tr>
                <th className="px-5 py-3 font-semibold">Título</th>
                <th className="px-5 py-3 font-semibold">Titular</th>
                <th className="px-5 py-3 font-semibold">Regra</th>
                <th className="px-5 py-3 font-semibold">Tamanho</th>
                <th className="px-5 py-3 font-semibold text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {documents.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-semibold text-[#2c3e50]">{d.title}</td>
                  <td className="px-5 py-3 text-[#52606d]">{d.ownerEmail}</td>
                  <td className="px-5 py-3 text-[#52606d]">
                    {ruleTypeLabel(d.ruleType)} · {ruleStatusLabel(d.ruleStatus)}
                  </td>
                  <td className="px-5 py-3 text-[#52606d] tabular-nums whitespace-nowrap">
                    {formatFileSize(d.fileSize)}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    {confirmDeleteDocId === d.id ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDeleteDocument(d.id)}
                          disabled={busy}
                          className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 rounded cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDocId(null)}
                          className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remover ${d.title}`}
                        onClick={() => setConfirmDeleteDocId(d.id)}
                        className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && documents.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#52606d]">
                    Nenhum documento cadastrado no cofre.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'quotas' && (
        <div className="space-y-6">
          {/* Resumo de consumo vs limites gratuitos */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#2c3e50]">
                  Monitoramento do Plano Gratuito
                </h2>
                <p className="text-xs text-[#52606d] mt-0.5">
                  Limites diários reiniciam à meia-noite no fuso do Pacífico ({todayUsage.dateKey}).
                  As travas automáticas pausam novas gravações antes de atingir 100% da cota grátis.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRecalculateUsage}
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#2c3e50] border border-slate-300 rounded-md hover:bg-slate-100 transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                Recalcular uso real
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Armazenamento Global */}
              {(() => {
                const softPct = percentOf(globalUsage.totalStorageBytes, quotaConfig.maxGlobalBytes);
                return (
                  <div className="border border-slate-200 rounded-md p-4 space-y-2">
                    <div className="text-xs font-medium text-[#52606d]">Armazenamento Global</div>
                    <div className="text-lg font-bold text-[#2c3e50] tabular-nums">
                      {formatFileSize(globalUsage.totalStorageBytes)}
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${progressColor(softPct)}`}
                        style={{ width: `${softPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-[#52606d] tabular-nums">
                      Meta segura: {formatFileSize(quotaConfig.maxGlobalBytes)} · Grátis oficial:{' '}
                      {formatFileSize(FIREBASE_FREE_LIMITS.globalStorageBytes)}
                    </div>
                  </div>
                );
              })()}

              {/* Leituras diárias */}
              {(() => {
                const softPct = percentOf(todayUsage.readsCount, quotaConfig.dailyReadSoftCap);
                return (
                  <div className="border border-slate-200 rounded-md p-4 space-y-2">
                    <div className="text-xs font-medium text-[#52606d]">Leituras hoje (fuso PT)</div>
                    <div className="text-lg font-bold text-[#2c3e50] tabular-nums">
                      {todayUsage.readsCount.toLocaleString('pt-BR')}
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${progressColor(softPct)}`}
                        style={{ width: `${softPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-[#52606d] tabular-nums">
                      Meta segura: {quotaConfig.dailyReadSoftCap.toLocaleString('pt-BR')} · Grátis
                      oficial: {FIREBASE_FREE_LIMITS.dailyReadUnits.toLocaleString('pt-BR')}/dia
                    </div>
                  </div>
                );
              })()}

              {/* Escritas diárias */}
              {(() => {
                const softPct = percentOf(todayUsage.writesCount, quotaConfig.dailyWriteSoftCap);
                return (
                  <div className="border border-slate-200 rounded-md p-4 space-y-2">
                    <div className="text-xs font-medium text-[#52606d]">Escritas hoje (fuso PT)</div>
                    <div className="text-lg font-bold text-[#2c3e50] tabular-nums">
                      {todayUsage.writesCount.toLocaleString('pt-BR')}
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${progressColor(softPct)}`}
                        style={{ width: `${softPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-[#52606d] tabular-nums">
                      Meta segura: {quotaConfig.dailyWriteSoftCap.toLocaleString('pt-BR')} · Grátis
                      oficial: {FIREBASE_FREE_LIMITS.dailyWriteUnits.toLocaleString('pt-BR')}/dia
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Política do Plano Gratuito */}
            <form
              onSubmit={handleSaveQuotaPolicy}
              className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-6 space-y-4"
            >
              <h3 className="text-base font-bold text-[#2c3e50]">
                Política do Plano Gratuito
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cfg-file-kb" className="block text-xs font-medium text-[#52606d] mb-1">
                    Máx. por arquivo (KB, até 500)
                  </label>
                  <input
                    id="cfg-file-kb"
                    type="number"
                    min={10}
                    max={500}
                    value={maxFileSizeKb}
                    onChange={(e) => setMaxFileSizeKb(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-user-docs" className="block text-xs font-medium text-[#52606d] mb-1">
                    Máx. documentos por usuário
                  </label>
                  <input
                    id="cfg-user-docs"
                    type="number"
                    min={1}
                    max={100}
                    value={maxDocsPerUser}
                    onChange={(e) => setMaxDocsPerUser(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-user-mb" className="block text-xs font-medium text-[#52606d] mb-1">
                    Espaço por usuário (MB)
                  </label>
                  <input
                    id="cfg-user-mb"
                    type="number"
                    min={0.5}
                    max={50}
                    step={0.5}
                    value={maxBytesPerUserMb}
                    onChange={(e) => setMaxBytesPerUserMb(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-global-mb" className="block text-xs font-medium text-[#52606d] mb-1">
                    Limite global seguro (MB, até 900)
                  </label>
                  <input
                    id="cfg-global-mb"
                    type="number"
                    min={10}
                    max={900}
                    value={maxGlobalBytesMb}
                    onChange={(e) => setMaxGlobalBytesMb(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-reads" className="block text-xs font-medium text-[#52606d] mb-1">
                    Meta segura leituras/dia (até 48k)
                  </label>
                  <input
                    id="cfg-reads"
                    type="number"
                    min={1000}
                    max={48000}
                    step={500}
                    value={dailyReadSoftCap}
                    onChange={(e) => setDailyReadSoftCap(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-writes" className="block text-xs font-medium text-[#52606d] mb-1">
                    Meta segura escritas/dia (até 38k)
                  </label>
                  <input
                    id="cfg-writes"
                    type="number"
                    min={500}
                    max={38000}
                    step={500}
                    value={dailyWriteSoftCap}
                    onChange={(e) => setDailyWriteSoftCap(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-sm text-[#2c3e50] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={protectionEnabled}
                  onChange={(e) => setProtectionEnabled(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#2563eb]"
                />
                <span>
                  Ativar <strong>modo proteção gratuito</strong> (bloqueia automaticamente novos
                  envios ao atingir a meta segura configurada acima)
                </span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                Salvar política gratuita
              </button>
            </form>

            {/* Histórico dos últimos 7 dias */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden h-fit">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-base font-bold text-[#2c3e50]">Histórico dos últimos 7 dias</h3>
                <p className="text-xs text-[#52606d] mt-0.5">
                  Total contabilizado na coleção leve de uso diário (estimativa interna).
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-[#52606d]">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Data (PT)</th>
                      <th className="px-5 py-3 font-semibold text-right">Leituras</th>
                      <th className="px-5 py-3 font-semibold text-right">Escritas</th>
                      <th className="px-5 py-3 font-semibold text-right">Envios</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dailyHistory.map((row) => (
                      <tr key={row.dateKey} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-[#2c3e50] tabular-nums">
                          {row.dateKey}
                        </td>
                        <td className="px-5 py-3 text-right text-[#52606d] tabular-nums">
                          {(row.readsCount || 0).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-5 py-3 text-right text-[#52606d] tabular-nums">
                          {(row.writesCount || 0).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-5 py-3 text-right text-[#52606d] tabular-nums">
                          {(row.uploadsCount || 0).toLocaleString('pt-BR')}
                        </td>
                      </tr>
                    ))}
                    {!loading && dailyHistory.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-5 py-8 text-center text-[#52606d]">
                          Nenhum registro diário contabilizado ainda.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddAdmin}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-4 h-fit"
          >
            <h2 className="text-base font-bold text-[#2c3e50]">Vincular novo administrador</h2>
            <div>
              <label htmlFor="admin-user-select" className="block text-xs font-medium text-[#52606d] mb-1">
                Usuário cadastrado
              </label>
              <select
                id="admin-user-select"
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                required
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Selecione um usuário...</option>
                {users
                  .filter((u) => !admins.some((a) => a.uid === u.uid))
                  .map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.name} ({u.email})
                    </option>
                  ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy || !newAdminUid}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md disabled:opacity-60 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              Adicionar como Admin
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden h-fit">
            <div className="px-6 py-4 border-b border-slate-200 text-sm text-[#52606d]">
              Administrador principal configurado nas regras:{' '}
              <strong className="text-[#2c3e50]">{BOOTSTRAPPED_ADMIN_EMAIL}</strong>
            </div>
            <div className="divide-y divide-slate-200">
              {admins.length === 0 ? (
                <div className="p-6 text-sm text-[#52606d]">
                  Nenhum UID adicional vinculado na coleção de administradores ainda. Clique em
                  &ldquo;Vincular minha conta&rdquo; acima para registrar sua conta.
                </div>
              ) : (
                admins.map((a) => (
                  <div key={a.uid} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[#2c3e50]">{a.name}</div>
                      <div className="text-xs text-[#52606d] tabular-nums">
                        {a.email} · UID: {a.uid}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveAdmin(a)}
                      disabled={busy || a.email === BOOTSTRAPPED_ADMIN_EMAIL}
                      title={
                        a.email === BOOTSTRAPPED_ADMIN_EMAIL
                          ? 'Administrador principal protegido'
                          : 'Remover privilégio'
                      }
                      className="p-2 text-slate-500 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {logs.length === 0 ? (
            <div className="p-6 text-sm text-[#52606d]">Nenhuma atividade registrada ainda.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-sm font-semibold text-[#2c3e50]">
                      {actionLabel(log.action)}
                    </div>
                    <div className="text-xs text-[#52606d] mt-0.5">
                      {log.actorName} — {log.details}
                    </div>
                  </div>
                  <span className="text-xs text-[#52606d] tabular-nums whitespace-nowrap">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
