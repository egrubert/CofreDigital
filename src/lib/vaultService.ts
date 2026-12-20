import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  applyStorageDelta,
  assertFreeQuotaAvailable,
  recordDailyQuotaDelta,
} from './quotaService';
import {
  emailKey,
  MAX_DETAILS_LENGTH,
  MAX_EDITOR_HTML_LENGTH,
  MAX_FILE_BASE64_LENGTH,
  MAX_FILENAME_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_UPLOAD_BYTES,
  normalizeEmail,
  sanitizeRichHtml,
  stripHtmlToText,
  truncate,
} from './validation';
import type {
  ActivityAction,
  ActivityLog,
  AdminAccount,
  AuthProviderKind,
  DocumentContent,
  DocumentShare,
  RuleApproval,
  RuleStatus,
  RuleType,
  UserProfile,
  VaultDocument,
} from '../types/vault';

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Usuário não autenticado.');
  }
  return uid;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo selecionado.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

// ==================== PERFIL ====================
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

const inFlightEnsureProfile = new Map<string, Promise<UserProfile>>();

export async function ensureUserProfile(params: {
  uid: string;
  name: string;
  email: string;
  cpf?: string;
  authProvider: AuthProviderKind;
  avatarUrl?: string;
}): Promise<UserProfile> {
  const inflight = inFlightEnsureProfile.get(params.uid);
  if (inflight) {
    return inflight;
  }

  const run = (async (): Promise<UserProfile> => {
    const path = `users/${params.uid}`;
    const userRef = doc(db, 'users', params.uid);
    const normalizedEmail = normalizeEmail(params.email || auth.currentUser?.email || '');
    const safeName = truncate(
      params.name.trim() || normalizedEmail.split('@')[0] || 'Usuário',
      MAX_NAME_LENGTH,
    );
    const safeCpf = (params.cpf || '').trim();
    const safeAvatar = truncate(params.avatarUrl || '', 500);

    try {
      return await runTransaction(db, async (tx) => {
        const snap = await tx.get(userRef);
        if (snap.exists()) {
          return snap.data() as UserProfile;
        }
        const payload = {
          uid: params.uid,
          name: safeName,
          email: normalizedEmail,
          cpf: safeCpf,
          authProvider: params.authProvider,
          avatarUrl: safeAvatar,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        tx.set(userRef, payload);
        return {
          uid: params.uid,
          name: safeName,
          email: normalizedEmail,
          cpf: safeCpf,
          authProvider: params.authProvider,
          avatarUrl: safeAvatar,
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })();

  inFlightEnsureProfile.set(params.uid, run);
  try {
    return await run;
  } finally {
    inFlightEnsureProfile.delete(params.uid);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { name: string; cpf: string; avatarUrl?: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      name: truncate(updates.name.trim(), MAX_NAME_LENGTH),
      cpf: updates.cpf.trim(),
      ...(updates.avatarUrl !== undefined ? { avatarUrl: truncate(updates.avatarUrl, 500) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ==================== AUDITORIA ====================
export async function logActivity(params: {
  ownerId: string;
  actorName: string;
  documentId: string;
  action: ActivityAction;
  details: string;
}): Promise<void> {
  const actorId = requireUid();
  const logRef = doc(collection(db, 'activityLogs'));
  const path = `activityLogs/${logRef.id}`;
  try {
    await setDoc(logRef, {
      ownerId: params.ownerId,
      actorId,
      actorName: truncate(params.actorName.trim() || 'Usuário', MAX_NAME_LENGTH),
      documentId: params.documentId,
      action: params.action,
      details: truncate(params.details.trim(), MAX_DETAILS_LENGTH),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listActivityLogsForOwner(documentId?: string): Promise<ActivityLog[]> {
  const uid = requireUid();
  const path = 'activityLogs';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    const logs = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
      .filter((l) => !documentId || l.documentId === documentId);
    logs.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
    return logs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ==================== DOCUMENTOS ====================
export async function listMyDocuments(): Promise<VaultDocument[]> {
  const uid = requireUid();
  const path = 'documents';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const docs = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<VaultDocument, 'id'>),
    }));
    docs.sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
    return docs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getDocumentById(docId: string): Promise<VaultDocument | null> {
  const path = `documents/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'documents', docId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<VaultDocument, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getDocumentContent(docId: string): Promise<DocumentContent | null> {
  const path = `documents/${docId}/content/main`;
  try {
    const snap = await getDoc(doc(db, 'documents', docId, 'content', 'main'));
    if (!snap.exists()) return null;
    return snap.data() as DocumentContent;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function uploadFileDocument(params: {
  file: File;
  customTitle?: string;
  ownerProfile: UserProfile;
}): Promise<VaultDocument> {
  const uid = requireUid();
  if (params.file.size > MAX_UPLOAD_BYTES) {
    throw new Error('O arquivo excede o limite de 500 KB permitido nesta versão gratuita.');
  }
  await assertFreeQuotaAvailable({
    uid,
    incomingBytes: params.file.size,
    isNewDocument: true,
    isUpload: true,
  });
  const base64 = await readFileAsBase64(params.file);
  if (base64.length > MAX_FILE_BASE64_LENGTH) {
    throw new Error('O arquivo codificado excede o limite permitido de armazenamento.');
  }
  const docRef = doc(collection(db, 'documents'));
  const title = truncate(
    (params.customTitle || '').trim() || params.file.name || 'Documento sem título',
    MAX_TITLE_LENGTH,
  );
  const fileName = truncate(params.file.name || 'arquivo', MAX_FILENAME_LENGTH);
  const mimeType = truncate(params.file.type || 'application/octet-stream', 120);
  const ownerEmail = normalizeEmail(auth.currentUser?.email || params.ownerProfile.email);
  const ownerName = truncate(params.ownerProfile.name || ownerEmail, MAX_NAME_LENGTH);

  const batch = writeBatch(db);
  batch.set(docRef, {
    ownerId: uid,
    ownerName,
    ownerEmail,
    title,
    storageKind: 'upload',
    fileName,
    mimeType,
    fileSize: params.file.size,
    contentSummary: truncate(`Arquivo enviado: ${fileName}`, MAX_SUMMARY_LENGTH),
    ruleType: 'NONE',
    ruleStatus: 'NONE',
    releaseAt: '',
    requiredApprovals: 0,
    approvedCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'documents', docRef.id, 'content', 'main'), {
    ownerId: uid,
    storageKind: 'upload',
    contentHtml: '',
    fileBase64: base64,
    mimeType,
    fileName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `documents/${docRef.id}`);
  }

  await Promise.all([
    applyStorageDelta({ ownerId: uid, bytesDelta: params.file.size, docsDelta: 1 }),
    recordDailyQuotaDelta({ reads: 3, writes: 4, uploads: 1 }),
    logActivity({
      ownerId: uid,
      actorName: ownerName,
      documentId: docRef.id,
      action: 'UPLOAD',
      details: `Upload do arquivo "${fileName}" (${Math.round(params.file.size / 1024)} KB).`,
    }),
  ]);

  return {
    id: docRef.id,
    ownerId: uid,
    ownerName,
    ownerEmail,
    title,
    storageKind: 'upload',
    fileName,
    mimeType,
    fileSize: params.file.size,
    contentSummary: truncate(`Arquivo enviado: ${fileName}`, MAX_SUMMARY_LENGTH),
    ruleType: 'NONE',
    ruleStatus: 'NONE',
    releaseAt: '',
    requiredApprovals: 0,
    approvedCount: 0,
  };
}

export async function saveEditorDocument(params: {
  docId?: string;
  title: string;
  rawHtml: string;
  ownerProfile: UserProfile;
}): Promise<string> {
  const uid = requireUid();
  const safeHtml = truncate(sanitizeRichHtml(params.rawHtml), MAX_EDITOR_HTML_LENGTH);
  const summary = truncate(
    stripHtmlToText(safeHtml) || 'Documento criado no editor digital.',
    MAX_SUMMARY_LENGTH,
  );
  const byteSize = Math.min(new Blob([safeHtml]).size, MAX_UPLOAD_BYTES);
  const title = truncate(params.title.trim() || 'Testamento digital sem título', MAX_TITLE_LENGTH);
  const ownerEmail = normalizeEmail(auth.currentUser?.email || params.ownerProfile.email);
  const ownerName = truncate(params.ownerProfile.name || ownerEmail, MAX_NAME_LENGTH);

  if (params.docId) {
    const prevDoc = await getDocumentById(params.docId);
    const prevSize = prevDoc?.fileSize || 0;
    const deltaBytes = byteSize - prevSize;
    if (deltaBytes > 0) {
      await assertFreeQuotaAvailable({
        uid,
        incomingBytes: deltaBytes,
        isNewDocument: false,
        isUpload: false,
      });
    }
    const batch = writeBatch(db);
    batch.update(doc(db, 'documents', params.docId), {
      title,
      contentSummary: summary,
      fileSize: byteSize,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'documents', params.docId, 'content', 'main'), {
      contentHtml: safeHtml,
      fileBase64: '',
      mimeType: 'text/html',
      fileName: truncate(`${title}.html`, MAX_FILENAME_LENGTH),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `documents/${params.docId}`);
    }

    // Atualizar título em compartilhamentos e aprovações existentes
    const shares = await listSharesByOwnerForDoc(params.docId);
    const approvals = await listApprovalsForDoc(params.docId);
    if (shares.length > 0 || approvals.length > 0) {
      const metaBatch = writeBatch(db);
      for (const s of shares) {
        metaBatch.update(doc(db, 'shares', s.id), {
          documentTitle: title,
          updatedAt: serverTimestamp(),
        });
      }
      for (const a of approvals) {
        metaBatch.update(doc(db, 'approvals', a.id), {
          documentTitle: title,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await metaBatch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, 'shares');
      }
    }

    await Promise.all([
      deltaBytes !== 0
        ? applyStorageDelta({ ownerId: uid, bytesDelta: deltaBytes, docsDelta: 0 })
        : Promise.resolve(),
      recordDailyQuotaDelta({ reads: 3, writes: 3 }),
      logActivity({
        ownerId: uid,
        actorName: ownerName,
        documentId: params.docId,
        action: 'UPDATE_NOTE',
        details: `Documento "${title}" atualizado no editor.`,
      }),
    ]);
    return params.docId;
  }

  await assertFreeQuotaAvailable({
    uid,
    incomingBytes: byteSize,
    isNewDocument: true,
    isUpload: false,
  });

  const docRef = doc(collection(db, 'documents'));
  const fileName = truncate(`${title}.html`, MAX_FILENAME_LENGTH);
  const batch = writeBatch(db);
  batch.set(docRef, {
    ownerId: uid,
    ownerName,
    ownerEmail,
    title,
    storageKind: 'editor',
    fileName,
    mimeType: 'text/html',
    fileSize: byteSize,
    contentSummary: summary,
    ruleType: 'NONE',
    ruleStatus: 'NONE',
    releaseAt: '',
    requiredApprovals: 0,
    approvedCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'documents', docRef.id, 'content', 'main'), {
    ownerId: uid,
    storageKind: 'editor',
    contentHtml: safeHtml,
    fileBase64: '',
    mimeType: 'text/html',
    fileName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `documents/${docRef.id}`);
  }
  await Promise.all([
    applyStorageDelta({ ownerId: uid, bytesDelta: byteSize, docsDelta: 1 }),
    recordDailyQuotaDelta({ reads: 3, writes: 4 }),
    logActivity({
      ownerId: uid,
      actorName: ownerName,
      documentId: docRef.id,
      action: 'CREATE_NOTE',
      details: `Documento "${title}" criado no editor digital.`,
    }),
  ]);
  return docRef.id;
}

export async function deleteDocumentCascade(docId: string): Promise<void> {
  const uid = requireUid();
  let removedBytes = 0;
  try {
    const docSnap = await getDoc(doc(db, 'documents', docId));
    if (docSnap.exists()) {
      removedBytes = Math.max(0, Number((docSnap.data() as VaultDocument).fileSize) || 0);
    }
    const shares = await listSharesByOwnerForDoc(docId);
    const approvals = await listApprovalsForDoc(docId);
    const batch = writeBatch(db);
    for (const s of shares) {
      batch.delete(doc(db, 'shares', s.id));
    }
    for (const a of approvals) {
      batch.delete(doc(db, 'approvals', a.id));
    }
    batch.delete(doc(db, 'documents', docId, 'content', 'main'));
    batch.delete(doc(db, 'documents', docId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `documents/${docId}`);
  }
  await Promise.all([
    applyStorageDelta({ ownerId: uid, bytesDelta: -removedBytes, docsDelta: -1 }),
    recordDailyQuotaDelta({ reads: 2, writes: 3 }),
  ]);
  await logActivity({
    ownerId: uid,
    actorName: auth.currentUser?.displayName || auth.currentUser?.email || 'Usuário',
    documentId: docId,
    action: 'DELETE',
    details: 'Documento e vínculos removidos do cofre.',
  });
}

// ==================== COMPARTILHAMENTOS ====================
export async function listSharesByOwnerForDoc(docId: string): Promise<DocumentShare[]> {
  const uid = requireUid();
  const path = 'shares';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('documentId', '==', docId),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<DocumentShare, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listSharesWithMe(): Promise<DocumentShare[]> {
  const user = auth.currentUser;
  if (!user?.email || !user.emailVerified) return [];
  const path = 'shares';
  try {
    const q = query(
      collection(db, path),
      where('recipientEmail', '==', normalizeEmail(user.email)),
      limit(50),
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<DocumentShare, 'id'>),
    }));
    items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrUpdateShare(params: {
  document: VaultDocument;
  recipientEmail: string;
  recipientCpf: string;
  canView: boolean;
  canDownload: boolean;
  actorName: string;
}): Promise<string> {
  const uid = requireUid();
  const normalizedEmail = normalizeEmail(params.recipientEmail);
  const shareId = `${params.document.id}__${emailKey(normalizedEmail)}`;
  const path = `shares/${shareId}`;
  const shareRef = doc(db, 'shares', shareId);
  try {
    const existingSnap = await getDoc(shareRef);
    if (existingSnap.exists()) {
      await updateDoc(shareRef, {
        canView: params.canView,
        canDownload: params.canDownload,
        recipientCpf: params.recipientCpf.trim(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(shareRef, {
        documentId: params.document.id,
        ownerId: uid,
        ownerName: truncate(params.document.ownerName, MAX_NAME_LENGTH),
        documentTitle: truncate(params.document.title, MAX_TITLE_LENGTH),
        storageKind: params.document.storageKind,
        fileName: truncate(params.document.fileName, MAX_FILENAME_LENGTH),
        mimeType: truncate(params.document.mimeType, 120),
        fileSize: params.document.fileSize,
        recipientEmail: normalizedEmail,
        recipientCpf: params.recipientCpf.trim(),
        canView: params.canView,
        canDownload: params.canDownload,
        ruleType: params.document.ruleType,
        ruleStatus: params.document.ruleStatus,
        releaseAt: params.document.releaseAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  await logActivity({
    ownerId: uid,
    actorName: params.actorName,
    documentId: params.document.id,
    action: 'SHARE',
    details: `Compartilhado com ${normalizedEmail}.`,
  });
  return shareId;
}

export async function revokeShare(share: DocumentShare, actorName: string): Promise<void> {
  const uid = requireUid();
  const path = `shares/${share.id}`;
  try {
    await deleteDoc(doc(db, 'shares', share.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  await logActivity({
    ownerId: uid,
    actorName,
    documentId: share.documentId,
    action: 'REVOKE_SHARE',
    details: `Acesso revogado para ${share.recipientEmail}.`,
  });
}

// ==================== REGRAS DE LIBERAÇÃO & APROVAÇÕES ====================
export async function listApprovalsForDoc(docId: string): Promise<RuleApproval[]> {
  const uid = requireUid();
  const path = 'approvals';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      where('documentId', '==', docId),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<RuleApproval, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listApprovalsForMe(): Promise<RuleApproval[]> {
  const user = auth.currentUser;
  if (!user?.email || !user.emailVerified) return [];
  const path = 'approvals';
  try {
    const q = query(
      collection(db, path),
      where('approverEmail', '==', normalizeEmail(user.email)),
      limit(50),
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<RuleApproval, 'id'>),
    }));
    items.sort((a, b) => Number(a.approved) - Number(b.approved));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveReleaseRule(params: {
  document: VaultDocument;
  ruleType: RuleType;
  approvers: { email: string; cpf: string }[];
  requiredApprovals: number;
  releaseAtIso: string;
  actorName: string;
}): Promise<void> {
  const uid = requireUid();
  const existingApprovals = await listApprovalsForDoc(params.document.id);
  const existingShares = await listSharesByOwnerForDoc(params.document.id);

  let nextStatus: RuleStatus = 'NONE';
  let required = 0;
  let releaseAtStr = '';
  let releaseAtTs: Timestamp | undefined;

  if (params.ruleType === 'DATE') {
    const parsedDate = new Date(params.releaseAtIso);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error('Informe uma data de liberação válida.');
    }
    releaseAtStr = parsedDate.toISOString();
    releaseAtTs = Timestamp.fromDate(parsedDate);
    nextStatus = parsedDate.getTime() <= Date.now() ? 'RELEASED' : 'PENDING';
  } else if (params.ruleType === 'ALL' || params.ruleType === 'SOME') {
    const cleanApprovers = params.approvers
      .map((a) => ({ email: normalizeEmail(a.email), cpf: a.cpf.trim() }))
      .filter((a) => a.email.length > 0);
    if (cleanApprovers.length === 0) {
      throw new Error('Adicione ao menos um aprovador com e-mail válido.');
    }
    required =
      params.ruleType === 'ALL'
        ? cleanApprovers.length
        : Math.max(1, Math.min(params.requiredApprovals, cleanApprovers.length));
    nextStatus = 'PENDING';
  }

  const batch = writeBatch(db);

  // Remover aprovações antigas
  for (const old of existingApprovals) {
    batch.delete(doc(db, 'approvals', old.id));
  }

  // Criar novas aprovações se regra ALL/SOME
  if (params.ruleType === 'ALL' || params.ruleType === 'SOME') {
    const seen = new Set<string>();
    for (const a of params.approvers) {
      const normalized = normalizeEmail(a.email);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      const approvalId = `${params.document.id}__${emailKey(normalized)}`;
      batch.set(doc(db, 'approvals', approvalId), {
        documentId: params.document.id,
        ownerId: uid,
        ownerName: truncate(params.document.ownerName, MAX_NAME_LENGTH),
        documentTitle: truncate(params.document.title, MAX_TITLE_LENGTH),
        approverEmail: normalized,
        approverCpf: a.cpf.trim(),
        ruleType: params.ruleType,
        requiredApprovals: required,
        approved: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Atualizar documento principal
  batch.update(doc(db, 'documents', params.document.id), {
    ruleType: params.ruleType,
    ruleStatus: nextStatus,
    releaseAt: releaseAtStr,
    ...(releaseAtTs ? { releaseAtTs } : { releaseAtTs: deleteField() }),
    requiredApprovals: required,
    approvedCount: 0,
    updatedAt: serverTimestamp(),
  });

  // Sincronizar status em todos os compartilhamentos ativos
  for (const share of existingShares) {
    batch.update(doc(db, 'shares', share.id), {
      ruleType: params.ruleType,
      ruleStatus: nextStatus,
      releaseAt: releaseAtStr,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `documents/${params.document.id}`);
  }

  await logActivity({
    ownerId: uid,
    actorName: params.actorName,
    documentId: params.document.id,
    action: nextStatus === 'RELEASED' ? 'RELEASE_RULE' : 'CREATE_RULE',
    details:
      params.ruleType === 'NONE'
        ? 'Regra removida (acesso imediato).'
        : params.ruleType === 'DATE'
          ? `Regra por data definida para ${new Date(releaseAtStr).toLocaleString('pt-BR')}.`
          : `Regra ${params.ruleType === 'ALL' ? 'TODOS' : 'ALGUNS'} (${required} aprovação(ões)).`,
  });
}

export async function approveRuleEntry(approval: RuleApproval, actorName: string): Promise<void> {
  const path = `approvals/${approval.id}`;
  try {
    await updateDoc(doc(db, 'approvals', approval.id), {
      approved: true,
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  await logActivity({
    ownerId: approval.ownerId,
    actorName,
    documentId: approval.documentId,
    action: 'APPROVE',
    details: `Aprovado por ${approval.approverEmail}.`,
  });
}

// Consolida aprovações ou vencimento de data para o proprietário do documento
export async function syncDocumentReleaseStatus(
  document: VaultDocument,
  approvals: RuleApproval[],
  shares: DocumentShare[],
  actorName: string,
): Promise<{ released: boolean; approvedCount: number }> {
  const approvedCount = approvals.filter((a) => a.approved).length;
  let shouldRelease = document.ruleStatus === 'RELEASED';

  if (document.ruleType === 'ALL' || document.ruleType === 'SOME') {
    const needed = document.requiredApprovals || approvals.length;
    if (needed > 0 && approvedCount >= needed) {
      shouldRelease = true;
    }
  } else if (document.ruleType === 'DATE' && document.releaseAt) {
    if (new Date(document.releaseAt).getTime() <= Date.now()) {
      shouldRelease = true;
    }
  }

  const nextStatus: RuleStatus =
    document.ruleType === 'NONE' ? 'NONE' : shouldRelease ? 'RELEASED' : 'PENDING';

  if (document.ruleStatus === nextStatus && document.approvedCount === approvedCount) {
    return { released: nextStatus === 'RELEASED', approvedCount };
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'documents', document.id), {
    ruleType: document.ruleType,
    ruleStatus: nextStatus,
    releaseAt: document.releaseAt,
    requiredApprovals: document.requiredApprovals,
    approvedCount,
    updatedAt: serverTimestamp(),
  });
  for (const s of shares) {
    batch.update(doc(db, 'shares', s.id), {
      documentTitle: document.title,
      ruleType: document.ruleType,
      ruleStatus: nextStatus,
      releaseAt: document.releaseAt,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `documents/${document.id}`);
  }

  if (document.ruleStatus !== 'RELEASED' && nextStatus === 'RELEASED') {
    await logActivity({
      ownerId: document.ownerId,
      actorName,
      documentId: document.id,
      action: 'RELEASE_RULE',
      details: 'Critério da regra atingido; documento liberado aos destinatários.',
    });
  }

  return { released: nextStatus === 'RELEASED', approvedCount };
}

// ==================== DOWNLOAD ====================
export function triggerBrowserDownload(content: DocumentContent, fallbackTitle: string): void {
  if (content.storageKind === 'editor') {
    const safeHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${fallbackTitle}</title></head><body style="font-family:sans-serif;max-width:760px;margin:40px auto;line-height:1.6;"><h1>${fallbackTitle}</h1>${sanitizeRichHtml(content.contentHtml)}</body></html>`;
    const blob = new Blob([safeHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = content.fileName || `${fallbackTitle}.html`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  const binary = atob(content.fileBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: content.mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = content.fileName || fallbackTitle;
  a.click();
  URL.revokeObjectURL(url);
}

// ==================== ADMINISTRAÇÃO (RBAC) ====================
export async function checkIsAdminRecord(uid: string): Promise<boolean> {
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch (error) {
    console.warn('Verificação de registro admin:', error);
    return false;
  }
}

export async function linkAdminAccount(params: {
  uid: string;
  email: string;
  name: string;
}): Promise<void> {
  const path = `admins/${params.uid}`;
  try {
    await setDoc(doc(db, 'admins', params.uid), {
      uid: params.uid,
      email: normalizeEmail(params.email),
      name: truncate(params.name.trim() || params.email, MAX_NAME_LENGTH),
      role: 'admin',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeAdminAccount(adminUid: string): Promise<void> {
  const path = `admins/${adminUid}`;
  try {
    await deleteDoc(doc(db, 'admins', adminUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listAllAdmins(): Promise<AdminAccount[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => d.data() as AdminAccount);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getAdminOverviewStats(): Promise<{
  usersCount: number;
  documentsCount: number;
  sharesCount: number;
  approvalsCount: number;
}> {
  try {
    const [usersSnap, docsSnap, sharesSnap, approvalsSnap] = await Promise.all([
      getCountFromServer(collection(db, 'users')),
      getCountFromServer(collection(db, 'documents')),
      getCountFromServer(collection(db, 'shares')),
      getCountFromServer(collection(db, 'approvals')),
    ]);
    return {
      usersCount: usersSnap.data().count,
      documentsCount: docsSnap.data().count,
      sharesCount: sharesSnap.data().count,
      approvalsCount: approvalsSnap.data().count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin/stats');
  }
}

export async function listAdminUsers(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => d.data() as UserProfile);
    items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAdminDocuments(): Promise<VaultDocument[]> {
  const path = 'documents';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<VaultDocument, 'id'>),
    }));
    items.sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAdminActivityLogs(): Promise<ActivityLog[]> {
  const path = 'activityLogs';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ActivityLog, 'id'>),
    }));
    items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminDeleteDocument(docId: string): Promise<void> {
  const path = `documents/${docId}`;
  let ownerId = '';
  let removedBytes = 0;
  try {
    const docSnap = await getDoc(doc(db, 'documents', docId));
    if (docSnap.exists()) {
      const data = docSnap.data() as VaultDocument;
      ownerId = data.ownerId;
      removedBytes = Math.max(0, Number(data.fileSize) || 0);
    }
    const [sharesSnap, approvalsSnap] = await Promise.all([
      getDocs(query(collection(db, 'shares'), where('documentId', '==', docId), limit(50))),
      getDocs(query(collection(db, 'approvals'), where('documentId', '==', docId), limit(50))),
    ]);
    const batch = writeBatch(db);
    sharesSnap.docs.forEach((d) => batch.delete(d.ref));
    approvalsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'documents', docId, 'content', 'main'));
    batch.delete(doc(db, 'documents', docId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  if (ownerId) {
    await Promise.all([
      applyStorageDelta({ ownerId, bytesDelta: -removedBytes, docsDelta: -1 }),
      recordDailyQuotaDelta({ reads: 2, writes: 3 }),
    ]);
  }
}
