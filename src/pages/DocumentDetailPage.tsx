import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';
import {
  actionLabel,
  formatCpfInput,
  formatDateTime,
  formatFileSize,
  isValidCpf,
  isValidEmail,
  ruleStatusLabel,
  ruleTypeLabel,
  sanitizeRichHtml,
} from '../lib/validation';
import {
  createOrUpdateShare,
  getDocumentById,
  getDocumentContent,
  listActivityLogsForOwner,
  listApprovalsForDoc,
  listSharesByOwnerForDoc,
  logActivity,
  revokeShare,
  saveReleaseRule,
  syncDocumentReleaseStatus,
  triggerBrowserDownload,
} from '../lib/vaultService';
import type {
  ActivityLog,
  DocumentContent,
  DocumentShare,
  RuleApproval,
  RuleType,
  VaultDocument,
} from '../types/vault';

type DetailTab = 'share' | 'rules' | 'history' | 'preview';

export function DocumentDetailPage() {
  const { id: docId } = useParams<{ id: string }>();
  const { firebaseUser, profile } = useAuth();

  const [documentItem, setDocumentItem] = useState<VaultDocument | null>(null);
  const [content, setContent] = useState<DocumentContent | null>(null);
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [approvals, setApprovals] = useState<RuleApproval[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [activeTab, setActiveTab] = useState<DetailTab>('share');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Form compartilhamento
  const [recipientEmail, setRecipientEmail] = useState('');
  const [recipientCpf, setRecipientCpf] = useState('');
  const [canView, setCanView] = useState(true);
  const [canDownload, setCanDownload] = useState(true);

  // Form regra de liberação
  const [ruleType, setRuleType] = useState<RuleType>('NONE');
  const [releaseDateInput, setReleaseDateInput] = useState('');
  const [requiredApprovals, setRequiredApprovals] = useState(1);
  const [approverInputs, setApproverInputs] = useState<{ email: string; cpf: string }[]>([
    { email: '', cpf: '' },
  ]);

  const isOwner = Boolean(documentItem && firebaseUser && documentItem.ownerId === firebaseUser.uid);

  const loadData = useCallback(async () => {
    if (!docId || !firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const docMeta = await getDocumentById(docId);
      if (!docMeta) {
        setError('Documento não encontrado ou você não tem acesso a ele.');
        setLoading(false);
        return;
      }
      setDocumentItem(docMeta);

      if (docMeta.ownerId === firebaseUser.uid) {
        const [docShares, docApprovals, docLogs] = await Promise.all([
          listSharesByOwnerForDoc(docId),
          listApprovalsForDoc(docId),
          listActivityLogsForOwner(docId),
        ]);
        setShares(docShares);
        setApprovals(docApprovals);
        setLogs(docLogs);

        setRuleType(docMeta.ruleType);
        setRequiredApprovals(docMeta.requiredApprovals || 1);
        if (docMeta.releaseAt) {
          const d = new Date(docMeta.releaseAt);
          if (!Number.isNaN(d.getTime())) {
            const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
              .toISOString()
              .slice(0, 16);
            setReleaseDateInput(localIso);
          }
        }
        if (docApprovals.length > 0) {
          setApproverInputs(
            docApprovals.map((a) => ({ email: a.approverEmail, cpf: a.approverCpf })),
          );
        }

        // Consolida automaticamente caso quórum/data já tenha sido atingido
        if (docMeta.ruleStatus === 'PENDING') {
          const syncRes = await syncDocumentReleaseStatus(
            docMeta,
            docApprovals,
            docShares,
            profile?.name || firebaseUser.email || 'Proprietário',
          );
          if (syncRes.released || syncRes.approvedCount !== docMeta.approvedCount) {
            setDocumentItem({
              ...docMeta,
              ruleStatus: syncRes.released ? 'RELEASED' : docMeta.ruleStatus,
              approvedCount: syncRes.approvedCount,
            });
          }
        }
      } else {
        setActiveTab('preview');
      }

      try {
        const loadedContent = await getDocumentContent(docId);
        setContent(loadedContent);
      } catch {
        setContent(null);
      }
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [docId, firebaseUser, profile?.name]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleShareSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!documentItem) return;
    setError(null);
    setFeedback(null);
    if (!isValidEmail(recipientEmail)) {
      setError('Informe um e-mail de destinatário válido.');
      return;
    }
    if (!isValidCpf(recipientCpf)) {
      setError('CPF inválido. Use 000.000.000-00 ou deixe em branco.');
      return;
    }
    setSaving(true);
    try {
      await createOrUpdateShare({
        document: documentItem,
        recipientEmail,
        recipientCpf,
        canView,
        canDownload,
        actorName: profile?.name || firebaseUser?.email || 'Proprietário',
      });
      setRecipientEmail('');
      setRecipientCpf('');
      setFeedback('Compartilhamento salvo com sucesso.');
      await loadData();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeShare = async (share: DocumentShare) => {
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      await revokeShare(share, profile?.name || firebaseUser?.email || 'Proprietário');
      setFeedback('Compartilhamento revogado.');
      await loadData();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!documentItem) return;
    setError(null);
    setFeedback(null);
    if ((ruleType === 'ALL' || ruleType === 'SOME')) {
      const valid = approverInputs.filter((a) => isValidEmail(a.email));
      if (valid.length === 0) {
        setError('Informe ao menos um aprovador com e-mail válido.');
        return;
      }
      if (valid.some((a) => !isValidCpf(a.cpf))) {
        setError('Verifique o formato do CPF dos aprovadores.');
        return;
      }
    }
    setSaving(true);
    try {
      await saveReleaseRule({
        document: documentItem,
        ruleType,
        approvers: approverInputs.filter((a) => isValidEmail(a.email)),
        requiredApprovals,
        releaseAtIso: releaseDateInput ? new Date(releaseDateInput).toISOString() : '',
        actorName: profile?.name || firebaseUser?.email || 'Proprietário',
      });
      setFeedback('Regra de liberação atualizada.');
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : extractFriendlyFirestoreMessage(err),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async () => {
    if (!documentItem) return;
    setError(null);
    try {
      const loaded = content || (await getDocumentContent(documentItem.id));
      if (!loaded) {
        setError('Este documento ainda está bloqueado ou indisponível.');
        return;
      }
      triggerBrowserDownload(loaded, documentItem.title);
      await logActivity({
        ownerId: documentItem.ownerId,
        actorName: profile?.name || firebaseUser?.email || 'Usuário',
        documentId: documentItem.id,
        action: 'DOWNLOAD',
        details: 'Download realizado na página do documento.',
      });
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    }
  };

  const approvedCount = approvals.filter((a) => a.approved).length;
  const targetCount = documentItem?.requiredApprovals || approvals.length || 0;
  const progressPct = targetCount > 0 ? Math.min(100, Math.round((approvedCount / targetCount) * 100)) : 0;

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 animate-pulse space-y-4">
        <div className="h-6 bg-slate-200 rounded w-1/3" />
        <div className="h-4 bg-slate-100 rounded w-2/3" />
        <div className="h-32 bg-slate-100 rounded w-full" />
      </div>
    );
  }

  if (!documentItem) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-4">
        <h1 className="text-xl font-bold text-[#2c3e50]">Documento indisponível</h1>
        <p className="text-sm text-[#52606d]">{error || 'Não foi possível carregar este item.'}</p>
        <Link
          to="/documents"
          className="inline-block px-5 py-2.5 bg-[#2563eb] text-white text-sm font-semibold rounded-md"
        >
          Voltar para Meus Documentos
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <Link
            to="/documents"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52606d] hover:text-[#2c3e50] mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Voltar para Meus Documentos
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#2c3e50]">{documentItem.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#52606d] tabular-nums">
            <span>{documentItem.storageKind === 'editor' ? 'Nota digital' : documentItem.fileName}</span>
            <span aria-hidden="true">·</span>
            <span>{formatFileSize(documentItem.fileSize)}</span>
            <span aria-hidden="true">·</span>
            <span>{ruleTypeLabel(documentItem.ruleType)}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                documentItem.ruleStatus === 'PENDING'
                  ? 'text-amber-700 font-medium'
                  : documentItem.ruleStatus === 'RELEASED'
                    ? 'text-emerald-700 font-medium'
                    : ''
              }
            >
              {ruleStatusLabel(documentItem.ruleStatus)}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isOwner && documentItem.storageKind === 'editor' && (
            <Link
              to={`/editor?id=${documentItem.id}`}
              className="px-4 py-2 text-xs font-semibold text-[#2c3e50] bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              Editar texto
            </Link>
          )}
          <button
            type="button"
            onClick={handleDownload}
            disabled={!content}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Baixar
          </button>
        </div>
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

      {/* Abas de gestão */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md w-fit max-w-full overflow-x-auto">
        {isOwner && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('share')}
              className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'share'
                  ? 'bg-white text-[#2c3e50] shadow-xs'
                  : 'text-slate-600 hover:text-[#2c3e50]'
              }`}
            >
              Compartilhamento ({shares.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('rules')}
              className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'rules'
                  ? 'bg-white text-[#2c3e50] shadow-xs'
                  : 'text-slate-600 hover:text-[#2c3e50]'
              }`}
            >
              Regras e Aprovações
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-white text-[#2c3e50] shadow-xs'
                  : 'text-slate-600 hover:text-[#2c3e50]'
              }`}
            >
              Histórico ({logs.length})
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('preview')}
          className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'preview'
              ? 'bg-white text-[#2c3e50] shadow-xs'
              : 'text-slate-600 hover:text-[#2c3e50]'
          }`}
        >
          Visualização
        </button>
      </div>

      {/* Aba Compartilhamento */}
      {isOwner && activeTab === 'share' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleShareSubmit}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-4 h-fit"
          >
            <h2 className="text-base font-bold text-[#2c3e50]">Adicionar destinatário</h2>
            <div>
              <label htmlFor="share-email" className="block text-xs font-medium text-[#52606d] mb-1">
                E-mail do destinatário
              </label>
              <input
                id="share-email"
                type="email"
                required
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="destinatario@exemplo.com"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="share-cpf" className="block text-xs font-medium text-[#52606d] mb-1">
                CPF (opcional)
              </label>
              <input
                id="share-cpf"
                type="text"
                value={recipientCpf}
                onChange={(e) => setRecipientCpf(formatCpfInput(e.target.value))}
                placeholder="000.000.000-00"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-md tabular-nums focus:border-[#2563eb] focus:outline-none"
              />
            </div>
            <div className="space-y-2 text-sm text-[#2c3e50]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={canView}
                  onChange={(e) => setCanView(e.target.checked)}
                />
                Permitir visualização
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={canDownload}
                  onChange={(e) => setCanDownload(e.target.checked)}
                />
                Permitir download
              </label>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Compartilhar'}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden h-fit">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-[#2c3e50]">Compartilhamentos ativos</h2>
            </div>
            {shares.length === 0 ? (
              <div className="p-6 text-sm text-[#52606d]">
                Este documento ainda não foi compartilhado com ninguém.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {shares.map((s) => (
                  <div key={s.id} className="px-6 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-[#2c3e50]">{s.recipientEmail}</div>
                      <div className="text-xs text-[#52606d] mt-0.5 tabular-nums">
                        {s.recipientCpf ? `CPF: ${s.recipientCpf} · ` : ''}
                        Visualizar: {s.canView ? 'Sim' : 'Não'} · Baixar:{' '}
                        {s.canDownload ? 'Sim' : 'Não'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeShare(s)}
                      disabled={saving}
                      aria-label={`Revogar ${s.recipientEmail}`}
                      className="p-2 text-slate-500 hover:text-red-600 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Aba Regras e Aprovações */}
      {isOwner && activeTab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveRule}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-6 space-y-4 h-fit"
          >
            <h2 className="text-base font-bold text-[#2c3e50]">Configurar regra de liberação</h2>
            <div>
              <label htmlFor="rule-type" className="block text-xs font-medium text-[#52606d] mb-1">
                Tipo de regra
              </label>
              <select
                id="rule-type"
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as RuleType)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white focus:border-[#2563eb] focus:outline-none"
              >
                <option value="NONE">Sem bloqueio (acesso imediato)</option>
                <option value="ALL">Todos os aprovadores devem aprovar</option>
                <option value="SOME">Quórum mínimo de aprovadores</option>
                <option value="DATE">Liberação por data programada</option>
              </select>
            </div>

            {ruleType === 'DATE' && (
              <div>
                <label htmlFor="rule-date" className="block text-xs font-medium text-[#52606d] mb-1">
                  Data e hora de liberação
                </label>
                <input
                  id="rule-date"
                  type="datetime-local"
                  required
                  value={releaseDateInput}
                  onChange={(e) => setReleaseDateInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md tabular-nums focus:border-[#2563eb] focus:outline-none"
                />
              </div>
            )}

            {(ruleType === 'ALL' || ruleType === 'SOME') && (
              <div className="space-y-3">
                {ruleType === 'SOME' && (
                  <div>
                    <label
                      htmlFor="rule-quorum"
                      className="block text-xs font-medium text-[#52606d] mb-1"
                    >
                      Quantidade mínima de aprovações
                    </label>
                    <input
                      id="rule-quorum"
                      type="number"
                      min={1}
                      max={Math.max(1, approverInputs.length)}
                      value={requiredApprovals}
                      onChange={(e) => setRequiredApprovals(Number(e.target.value) || 1)}
                      className="w-28 px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#52606d]">Aprovadores</span>
                  {approverInputs.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2">
                      <input
                        type="email"
                        required
                        placeholder="aprovador@exemplo.com"
                        value={row.email}
                        onChange={(e) =>
                          setApproverInputs((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, email: e.target.value } : item,
                            ),
                          )
                        }
                        className="col-span-6 px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                      <input
                        type="text"
                        placeholder="CPF (opcional)"
                        value={row.cpf}
                        onChange={(e) =>
                          setApproverInputs((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, cpf: formatCpfInput(e.target.value) } : item,
                            ),
                          )
                        }
                        className="col-span-5 px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                      />
                      <button
                        type="button"
                        aria-label="Remover aprovador"
                        disabled={approverInputs.length === 1}
                        onClick={() =>
                          setApproverInputs((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="col-span-1 flex items-center justify-center text-slate-500 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setApproverInputs((prev) => [...prev, { email: '', cpf: '' }])}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563eb] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Adicionar aprovador
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Aplicando regra...' : 'Salvar Regra'}
            </button>
          </form>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-6 space-y-4 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#2c3e50]">Progresso de aprovação</h2>
              <button
                type="button"
                onClick={() => void loadData()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563eb] hover:underline cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Atualizar
              </button>
            </div>

            {documentItem.ruleType === 'NONE' && (
              <p className="text-sm text-[#52606d]">
                Nenhuma restrição ativa. Destinatários compartilhados podem acessar imediatamente.
              </p>
            )}

            {documentItem.ruleType === 'DATE' && (
              <p className="text-sm text-[#52606d] tabular-nums">
                Liberação programada para <strong>{formatDateTime(documentItem.releaseAt)}</strong>.
                Status atual: <strong>{ruleStatusLabel(documentItem.ruleStatus)}</strong>.
              </p>
            )}

            {(documentItem.ruleType === 'ALL' || documentItem.ruleType === 'SOME') && (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-[#52606d] tabular-nums">
                    <span>
                      {approvedCount} de {targetCount} aprovação(ões) necessária(s)
                    </span>
                    <span>{progressPct}%</span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {approvals.map((a) => (
                    <div
                      key={a.id}
                      className="px-4 py-3 flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="truncate text-[#2c3e50]">{a.approverEmail}</span>
                      {a.approved ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Aprovado
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                          Pendente
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Aba Histórico */}
      {isOwner && activeTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {logs.length === 0 ? (
            <div className="p-6 text-sm text-[#52606d]">
              Nenhuma atividade registrada para este documento ainda.
            </div>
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

      {/* Aba Visualização */}
      {activeTab === 'preview' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          {!content ? (
            <p className="text-sm text-[#52606d]">
              O conteúdo está protegido por regra de liberação pendente ou não está disponível.
            </p>
          ) : content.storageKind === 'editor' ? (
            <div
              className="vault-prose text-sm sm:text-base"
              dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(content.contentHtml) }}
            />
          ) : content.mimeType.startsWith('image/') ? (
            <img
              src={`data:${content.mimeType};base64,${content.fileBase64}`}
              alt={documentItem.title}
              className="max-w-full rounded border border-slate-200"
            />
          ) : (
            <div className="text-sm text-[#52606d] space-y-3">
              <p>
                Arquivo: <strong className="text-[#2c3e50]">{content.fileName}</strong> (
                {content.mimeType})
              </p>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                Baixar arquivo
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
