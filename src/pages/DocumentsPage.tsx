import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Lock,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';
import {
  compressImageToLimit,
  DEFAULT_FREE_TIER_CONFIG,
  getFreeTierConfig,
  getUserQuota,
  syncMyUserQuotaFromDocs,
} from '../lib/quotaService';
import {
  formatDateTime,
  formatFileSize,
  ruleStatusLabel,
  ruleTypeLabel,
} from '../lib/validation';
import {
  approveRuleEntry,
  deleteDocumentCascade,
  getDocumentContent,
  listApprovalsForMe,
  listMyDocuments,
  listSharesWithMe,
  logActivity,
  triggerBrowserDownload,
  uploadFileDocument,
} from '../lib/vaultService';
import type {
  DocumentShare,
  FreeTierConfig,
  RuleApproval,
  UserQuota,
  VaultDocument,
} from '../types/vault';

type StatusFilter = 'ALL' | 'NONE' | 'PENDING' | 'RELEASED';

export function DocumentsPage() {
  const { firebaseUser, profile, emailVerified, sendVerification, refreshAuthState } = useAuth();
  const [myDocuments, setMyDocuments] = useState<VaultDocument[]>([]);
  const [sharedWithMe, setSharedWithMe] = useState<DocumentShare[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<RuleApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Busca e filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  // Upload
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [quotaConfig, setQuotaConfig] = useState<FreeTierConfig>(DEFAULT_FREE_TIER_CONFIG);
  const [userQuota, setUserQuota] = useState<UserQuota>({
    ownerId: '',
    storageBytes: 0,
    documentsCount: 0,
  });

  // Confirmação inline de exclusão
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);

  const loadVault = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [docs, shares, approvals, config, quota] = await Promise.all([
        listMyDocuments(),
        listSharesWithMe(),
        listApprovalsForMe(),
        getFreeTierConfig(),
        getUserQuota(firebaseUser.uid),
      ]);
      setMyDocuments(docs);
      setSharedWithMe(shares);
      setPendingApprovals(approvals);
      setQuotaConfig(config);

      if (docs.length > 0 && quota.documentsCount === 0) {
        try {
          const synced = await syncMyUserQuotaFromDocs(firebaseUser.uid);
          setUserQuota(synced);
        } catch {
          setUserQuota({
            ownerId: firebaseUser.uid,
            storageBytes: docs.reduce((acc, item) => acc + (item.fileSize || 0), 0),
            documentsCount: docs.length,
          });
        }
      } else {
        setUserQuota(quota);
      }
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return myDocuments.filter((doc) => {
      const matchesStatus = statusFilter === 'ALL' || doc.ruleStatus === statusFilter;
      const matchesQuery =
        !q ||
        doc.title.toLowerCase().includes(q) ||
        doc.fileName.toLowerCase().includes(q) ||
        doc.contentSummary.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [myDocuments, searchQuery, statusFilter]);

  const maxFileBytes = quotaConfig.maxFileSizeBytes;
  const maxFileKb = Math.round(maxFileBytes / 1024);
  const storagePercent = Math.min(
    100,
    quotaConfig.maxBytesPerUser > 0
      ? Math.round((userQuota.storageBytes / quotaConfig.maxBytesPerUser) * 100)
      : 0,
  );
  const docsPercent = Math.min(
    100,
    quotaConfig.maxDocsPerUser > 0
      ? Math.round((userQuota.documentsCount / quotaConfig.maxDocsPerUser) * 100)
      : 0,
  );
  const isAtDocLimit =
    quotaConfig.protectionEnabled && userQuota.documentsCount >= quotaConfig.maxDocsPerUser;
  const isAtStorageLimit =
    quotaConfig.protectionEnabled && userQuota.storageBytes >= quotaConfig.maxBytesPerUser;

  const barColorClass = (pct: number) =>
    pct >= 100 ? 'bg-red-600' : pct >= 80 ? 'bg-amber-500' : 'bg-[#2563eb]';

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !profile) return;
    setError(null);
    setFeedback(null);

    setUploading(true);
    try {
      let fileToUpload = selectedFile;
      let compressedNote = '';

      if (fileToUpload.size > maxFileBytes) {
        if (fileToUpload.type.startsWith('image/') && fileToUpload.type !== 'image/svg+xml') {
          const compressed = await compressImageToLimit(fileToUpload, maxFileBytes);
          if (!compressed) {
            setError(
              `Não foi possível comprimir esta imagem abaixo do limite gratuito de ${maxFileKb} KB. Reduza a resolução e tente novamente.`,
            );
            return;
          }
          compressedNote = ` Imagem comprimida automaticamente de ${formatFileSize(selectedFile.size)} para ${formatFileSize(compressed.size)}.`;
          fileToUpload = compressed;
        } else {
          setError(
            `O arquivo excede o limite gratuito de ${maxFileKb} KB por arquivo. Envie uma versão menor ou converta para PDF compactado.`,
          );
          return;
        }
      }

      await uploadFileDocument({
        file: fileToUpload,
        customTitle,
        ownerProfile: profile,
      });
      setSelectedFile(null);
      setCustomTitle('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFeedback(`Arquivo enviado com segurança para o seu cofre.${compressedNote}`);
      await loadVault();
    } catch (err) {
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : extractFriendlyFirestoreMessage(err),
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadOwn = async (docItem: VaultDocument) => {
    setError(null);
    setBusyId(docItem.id);
    try {
      const content = await getDocumentContent(docItem.id);
      if (!content) {
        setError('Conteúdo do documento não encontrado.');
        return;
      }
      triggerBrowserDownload(content, docItem.title);
      await logActivity({
        ownerId: docItem.ownerId,
        actorName: profile?.name || firebaseUser?.email || 'Usuário',
        documentId: docItem.id,
        action: 'DOWNLOAD',
        details: `Download realizado pelo proprietário.`,
      });
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadShared = async (share: DocumentShare) => {
    setError(null);
    setBusyId(share.id);
    try {
      const content = await getDocumentContent(share.documentId);
      if (!content) {
        setError('Conteúdo do documento indisponível.');
        return;
      }
      triggerBrowserDownload(content, share.documentTitle);
      await logActivity({
        ownerId: share.ownerId,
        actorName: profile?.name || firebaseUser?.email || 'Destinatário',
        documentId: share.documentId,
        action: 'DOWNLOAD',
        details: `Download realizado por ${share.recipientEmail}.`,
      });
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (docId: string) => {
    setError(null);
    setFeedback(null);
    setBusyId(docId);
    try {
      await deleteDocumentCascade(docId);
      setConfirmDeleteId(null);
      setFeedback('Documento removido do cofre.');
      await loadVault();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (approval: RuleApproval) => {
    setError(null);
    setFeedback(null);
    setBusyId(approval.id);
    try {
      await approveRuleEntry(approval, profile?.name || firebaseUser?.email || 'Aprovador');
      setFeedback(
        `Aprovação registrada para "${approval.documentTitle}". O proprietário poderá consolidar a liberação ao acessar o documento.`,
      );
      await loadVault();
    } catch (err) {
      setError(extractFriendlyFirestoreMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleResendVerification = async () => {
    setVerifyLoading(true);
    setError(null);
    setFeedback(null);
    try {
      await sendVerification();
      setFeedback('E-mail de confirmação reenviado. Verifique sua caixa de entrada.');
    } catch {
      setError('Aguarde alguns instantes antes de reenviar o e-mail de confirmação.');
    } finally {
      setVerifyLoading(false);
    }
  };

  const handleCheckVerified = async () => {
    setVerifyLoading(true);
    try {
      await refreshAuthState();
      await loadVault();
    } finally {
      setVerifyLoading(false);
    }
  };

  const isShareDatePassed = (share: DocumentShare) =>
    share.ruleType === 'DATE' && share.releaseAt && new Date(share.releaseAt).getTime() <= Date.now();

  return (
    <div className="space-y-8">
      {/* Cabeçalho do Cofre */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#2c3e50]">Meus Documentos</h1>
          <p className="text-sm text-[#52606d] mt-1">
            Gerencie arquivos enviados, notas digitais, compartilhamentos e regras de liberação.
          </p>
        </div>
        <Link
          to="/editor"
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#2c3e50] hover:bg-[#1f2d3b] text-white text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <FilePlus2 className="w-4 h-4" aria-hidden="true" />
          Novo no Editor
        </Link>
      </div>

      {/* Aviso de e-mail não confirmado (contas e-mail/senha) */}
      {!emailVerified && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-amber-900">
            <strong>Confirme seu e-mail</strong> para visualizar documentos compartilhados com você
            e registrar aprovações.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResendVerification}
              disabled={verifyLoading}
              className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              Reenviar link
            </button>
            <button
              type="button"
              onClick={handleCheckVerified}
              disabled={verifyLoading}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              Já confirmei
            </button>
          </div>
        </div>
      )}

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

      {/* Formulário de Upload + Espaço Gratuito */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-[#2c3e50]">Enviar novo arquivo</h2>
            <p className="text-xs text-[#52606d] mt-0.5">
              Plano gratuito ativo: imagens maiores que {maxFileKb} KB são comprimidas no seu
              navegador antes do envio.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 lg:w-[440px] shrink-0">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-medium text-[#52606d]">Espaço gratuito</span>
                <span className="font-semibold text-[#2c3e50] tabular-nums">
                  {formatFileSize(userQuota.storageBytes)} /{' '}
                  {formatFileSize(quotaConfig.maxBytesPerUser)}
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${barColorClass(storagePercent)}`}
                  style={{ width: `${storagePercent}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-medium text-[#52606d]">Documentos</span>
                <span className="font-semibold text-[#2c3e50] tabular-nums">
                  {userQuota.documentsCount} / {quotaConfig.maxDocsPerUser}
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${barColorClass(docsPercent)}`}
                  style={{ width: `${docsPercent}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {(isAtDocLimit || isAtStorageLimit) && (
          <div className="px-4 py-3 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md">
            Você atingiu o limite gratuito da sua conta. Exclua um documento antigo abaixo para
            liberar espaço e continuar enviando arquivos.
          </div>
        )}

        <form onSubmit={handleUpload} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label htmlFor="upload-file" className="block text-xs font-medium text-[#52606d] mb-1">
              Arquivo (máx. {maxFileKb} KB)
            </label>
            <input
              ref={fileInputRef}
              id="upload-file"
              type="file"
              required
              disabled={isAtDocLimit || isAtStorageLimit}
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              className="w-full text-sm text-slate-700 border border-slate-300 rounded-md px-3 py-2 bg-white file:mr-3 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-[#2c3e50] hover:file:bg-slate-200 disabled:opacity-60"
            />
          </div>
          <div className="md:col-span-5">
            <label htmlFor="upload-title" className="block text-xs font-medium text-[#52606d] mb-1">
              Nome do documento (opcional)
            </label>
            <input
              id="upload-title"
              type="text"
              maxLength={200}
              disabled={isAtDocLimit || isAtStorageLimit}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Ex.: Contrato, laudo ou documento importante"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none disabled:opacity-60"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={uploading || !selectedFile || isAtDocLimit || isAtStorageLimit}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              {uploading ? 'Enviando...' : 'Enviar'}
            </button>
          </div>
        </form>
      </section>

      {/* Barra de busca e filtros segmentados */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título ou arquivo..."
            className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-md focus:border-[#2563eb] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
          {(
            [
              { id: 'ALL', label: 'Todos' },
              { id: 'NONE', label: 'Sem regra' },
              { id: 'PENDING', label: 'Pendentes' },
              { id: 'RELEASED', label: 'Liberados' },
            ] as { id: StatusFilter; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === item.id
                  ? 'bg-white text-[#2c3e50] shadow-xs'
                  : 'text-slate-600 hover:text-[#2c3e50]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Lista de Meus Documentos */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-200">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-5 animate-pulse flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-200 rounded w-1/3" />
                  <div className="h-3 bg-slate-100 rounded w-1/2" />
                </div>
                <div className="h-8 bg-slate-100 rounded w-40" />
              </div>
            ))}
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
            <h3 className="text-base font-semibold text-[#2c3e50]">
              {myDocuments.length === 0
                ? 'Seu cofre ainda está vazio'
                : 'Nenhum documento encontrado para este filtro'}
            </h3>
            <p className="text-sm text-[#52606d] mt-1">
              {myDocuments.length === 0
                ? 'Envie um arquivo acima ou redija seu primeiro documento no editor.'
                : 'Ajuste o termo de busca ou o filtro selecionado.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredDocuments.map((docItem) => (
              <div
                key={docItem.id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/documents/${docItem.id}`}
                    className="text-base font-bold text-[#2c3e50] hover:text-[#2563eb] transition-colors break-words"
                  >
                    {docItem.title}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#52606d] tabular-nums">
                    <span>{docItem.storageKind === 'editor' ? 'Nota digital' : docItem.fileName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatFileSize(docItem.fileSize)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ruleTypeLabel(docItem.ruleType)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        docItem.ruleStatus === 'PENDING'
                          ? 'text-amber-700 font-medium'
                          : docItem.ruleStatus === 'RELEASED'
                            ? 'text-emerald-700 font-medium'
                            : 'text-[#52606d]'
                      }
                    >
                      {ruleStatusLabel(docItem.ruleStatus)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Atualizado em {formatDateTime(docItem.updatedAt)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Link
                    to={`/documents/${docItem.id}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#2c3e50] border border-slate-300 rounded hover:bg-slate-100 transition-colors whitespace-nowrap"
                  >
                    <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Compartilhar e Regras
                  </Link>
                  {docItem.storageKind === 'editor' && (
                    <Link
                      to={`/editor?id=${docItem.id}`}
                      className="px-3 py-1.5 text-xs font-semibold text-[#2c3e50] border border-slate-300 rounded hover:bg-slate-100 transition-colors whitespace-nowrap"
                    >
                      Editar
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDownloadOwn(docItem)}
                    disabled={busyId === docItem.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Baixar
                  </button>
                  {confirmDeleteId === docItem.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDelete(docItem.id)}
                        disabled={busyId === docItem.id}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer whitespace-nowrap"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Excluir ${docItem.title}`}
                      onClick={() => setConfirmDeleteId(docItem.id)}
                      className="p-1.5 text-slate-500 hover:text-red-600 border border-transparent hover:border-red-200 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Aprovações solicitadas a mim */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-[#2c3e50]">Aprovações de Liberação</h2>
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {pendingApprovals.length === 0 ? (
            <div className="px-6 py-8 text-sm text-[#52606d]">
              Nenhuma solicitação de aprovação vinculada ao seu e-mail no momento.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {pendingApprovals.map((item) => (
                <div
                  key={item.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <h3 className="text-sm font-bold text-[#2c3e50]">{item.documentTitle}</h3>
                    <div className="mt-1 text-xs text-[#52606d] flex flex-wrap items-center gap-x-2 tabular-nums">
                      <span>Titular: {item.ownerName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{ruleTypeLabel(item.ruleType)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Mínimo exigido: {item.requiredApprovals}</span>
                      <span aria-hidden="true">·</span>
                      <span className={item.approved ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                        {item.approved ? 'Aprovado por você' : 'Aguardando sua aprovação'}
                      </span>
                    </div>
                  </div>
                  {item.approved ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      Confirmado
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApprove(item)}
                      disabled={busyId === item.id}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      {busyId === item.id ? 'Registrando...' : 'Aprovar Liberação'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Documentos compartilhados comigo */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-[#2c3e50]">Compartilhados comigo</h2>
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {sharedWithMe.length === 0 ? (
            <div className="px-6 py-8 text-sm text-[#52606d]">
              Nenhum documento compartilhado com o seu e-mail até o momento.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {sharedWithMe.map((share) => {
                const released =
                  share.ruleStatus === 'NONE' ||
                  share.ruleStatus === 'RELEASED' ||
                  isShareDatePassed(share);
                return (
                  <div
                    key={share.id}
                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div>
                      <h3 className="text-sm font-bold text-[#2c3e50]">{share.documentTitle}</h3>
                      <div className="mt-1 text-xs text-[#52606d] flex flex-wrap items-center gap-x-2 tabular-nums">
                        <span>Compartilhado por {share.ownerName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatFileSize(share.fileSize)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ruleTypeLabel(share.ruleType)}</span>
                        {share.ruleType === 'DATE' && share.releaseAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Liberação em {formatDateTime(share.releaseAt)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    {released ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <Link
                          to={`/documents/${share.documentId}`}
                          className="px-3 py-1.5 text-xs font-semibold text-[#2c3e50] border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                        >
                          Visualizar
                        </Link>
                        {share.canDownload && (
                          <button
                            type="button"
                            onClick={() => handleDownloadShared(share)}
                            disabled={busyId === share.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            Baixar
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        Bloqueado pela regra
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
