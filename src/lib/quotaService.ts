import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { DailyUsage, FreeTierConfig, GlobalUsage, UserQuota } from '../types/vault';

// Limites oficiais gratuitos do Firestore Enterprise (Spark plan — reset diário à meia-noite PT)
export const FIREBASE_FREE_LIMITS = {
  dailyReadUnits: 50_000,
  dailyWriteUnits: 40_000,
  dailyRealtimeUnits: 50_000,
  globalStorageBytes: 1_073_741_824, // 1 GiB
  hardMaxFileBytes: 512_000, // 500 KB por upload para manter segurança abaixo de 1 MiB/doc
};

// Configuração padrão conservadora (80% das cotas gratuitas)
export const DEFAULT_FREE_TIER_CONFIG: FreeTierConfig = {
  maxFileSizeBytes: 512_000, // 500 KB por arquivo
  maxDocsPerUser: 15, // até 15 documentos por usuário
  maxBytesPerUser: 5 * 1024 * 1024, // 5 MB por usuário
  maxGlobalBytes: 800 * 1024 * 1024, // 800 MB global (margem de 200 MB abaixo de 1 GiB)
  dailyReadSoftCap: 40_000, // 80% de 50k/dia
  dailyWriteSoftCap: 32_000, // 80% de 40k/dia
  protectionEnabled: true,
};

// Data no fuso do Pacífico (mesmo fuso de reset das cotas gratuitas do Firestore)
export function getPacificDateKey(date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

// Cache curto em memória para evitar gastar leituras extras verificando config/cota
let cachedConfig: { data: FreeTierConfig; expiresAt: number } | null = null;
const CONFIG_TTL_MS = 5 * 60 * 1000;

export async function getFreeTierConfig(forceRefresh = false): Promise<FreeTierConfig> {
  if (!forceRefresh && cachedConfig && Date.now() < cachedConfig.expiresAt) {
    return cachedConfig.data;
  }
  try {
    const snap = await getDoc(doc(db, 'systemConfig', 'freeTier'));
    const config = snap.exists()
      ? ({ ...DEFAULT_FREE_TIER_CONFIG, ...(snap.data() as FreeTierConfig) })
      : DEFAULT_FREE_TIER_CONFIG;
    cachedConfig = { data: config, expiresAt: Date.now() + CONFIG_TTL_MS };
    return config;
  } catch (error) {
    console.warn('Usando configuração padrão de cota gratuita:', error);
    return DEFAULT_FREE_TIER_CONFIG;
  }
}

export async function saveFreeTierConfig(config: Omit<FreeTierConfig, 'updatedAt'>): Promise<void> {
  const sanitized: Omit<FreeTierConfig, 'updatedAt'> = {
    maxFileSizeBytes: Math.max(10_240, Math.min(Math.round(config.maxFileSizeBytes), 512_000)),
    maxDocsPerUser: Math.max(1, Math.min(Math.round(config.maxDocsPerUser), 100)),
    maxBytesPerUser: Math.max(512_000, Math.min(Math.round(config.maxBytesPerUser), 52_428_800)),
    maxGlobalBytes: Math.max(10_485_760, Math.min(Math.round(config.maxGlobalBytes), 943_718_400)),
    dailyReadSoftCap: Math.max(1_000, Math.min(Math.round(config.dailyReadSoftCap), 48_000)),
    dailyWriteSoftCap: Math.max(500, Math.min(Math.round(config.dailyWriteSoftCap), 38_000)),
    protectionEnabled: Boolean(config.protectionEnabled),
  };
  try {
    await setDoc(doc(db, 'systemConfig', 'freeTier'), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
    cachedConfig = { data: sanitized, expiresAt: Date.now() + CONFIG_TTL_MS };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'systemConfig/freeTier');
  }
}

export async function getUserQuota(uid: string): Promise<UserQuota> {
  try {
    const snap = await getDoc(doc(db, 'userQuotas', uid));
    if (snap.exists()) {
      return snap.data() as UserQuota;
    }
    return { ownerId: uid, storageBytes: 0, documentsCount: 0 };
  } catch (error) {
    console.warn('Erro ao consultar cota do usuário:', error);
    return { ownerId: uid, storageBytes: 0, documentsCount: 0 };
  }
}

export async function getGlobalUsage(): Promise<GlobalUsage> {
  try {
    const snap = await getDoc(doc(db, 'systemUsage', 'global'));
    if (snap.exists()) {
      return snap.data() as GlobalUsage;
    }
    return { totalStorageBytes: 0, totalDocuments: 0 };
  } catch (error) {
    console.warn('Erro ao consultar uso global:', error);
    return { totalStorageBytes: 0, totalDocuments: 0 };
  }
}

export async function getDailyUsage(dateKey = getPacificDateKey()): Promise<DailyUsage> {
  try {
    const snap = await getDoc(doc(db, 'usageDaily', dateKey));
    if (snap.exists()) {
      return snap.data() as DailyUsage;
    }
    return { dateKey, readsCount: 0, writesCount: 0, uploadsCount: 0 };
  } catch (error) {
    console.warn('Erro ao consultar uso diário:', error);
    return { dateKey, readsCount: 0, writesCount: 0, uploadsCount: 0 };
  }
}

export async function listRecentDailyUsage(days = 7): Promise<DailyUsage[]> {
  try {
    const snap = await getDocs(query(collection(db, 'usageDaily'), limit(days)));
    const items = snap.docs.map((d) => d.data() as DailyUsage);
    items.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'usageDaily');
  }
}

// Registra uso diário estimado em transação segura (sem criar custos desnecessários)
export async function recordDailyQuotaDelta(delta: {
  reads?: number;
  writes?: number;
  uploads?: number;
}): Promise<void> {
  const reads = Math.max(0, Math.min(Math.round(delta.reads || 0), 50));
  const writes = Math.max(0, Math.min(Math.round(delta.writes || 0), 50));
  const uploads = Math.max(0, Math.min(Math.round(delta.uploads || 0), 5));
  if (reads === 0 && writes === 0 && uploads === 0) return;

  const dateKey = getPacificDateKey();
  const dailyRef = doc(db, 'usageDaily', dateKey);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(dailyRef);
      if (!snap.exists()) {
        tx.set(dailyRef, {
          dateKey,
          readsCount: reads,
          writesCount: writes,
          uploadsCount: uploads,
          updatedAt: serverTimestamp(),
        });
      } else {
        const current = snap.data() as DailyUsage;
        tx.update(dailyRef, {
          readsCount: Math.min((current.readsCount || 0) + reads, 1_000_000),
          writesCount: Math.min((current.writesCount || 0) + writes, 1_000_000),
          uploadsCount: Math.min((current.uploadsCount || 0) + uploads, 100_000),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    // Nunca impede a ação do usuário se apenas a telemetria de cota falhar
    console.warn('Aviso ao registrar consumo diário estimado:', error);
  }
}

// Atualiza espaço e contagem por usuário + global em transações atômicas
export async function applyStorageDelta(params: {
  ownerId: string;
  bytesDelta: number;
  docsDelta: number;
}): Promise<void> {
  const clampedBytes = Math.max(-512_000, Math.min(Math.round(params.bytesDelta), 512_000));
  const clampedDocs = Math.max(-1, Math.min(Math.round(params.docsDelta), 1));

  const userQuotaRef = doc(db, 'userQuotas', params.ownerId);
  const globalRef = doc(db, 'systemUsage', 'global');

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, globalSnap] = await Promise.all([
        tx.get(userQuotaRef),
        tx.get(globalRef),
      ]);

      const curUserBytes = userSnap.exists() ? (userSnap.data() as UserQuota).storageBytes || 0 : 0;
      const curUserDocs = userSnap.exists() ? (userSnap.data() as UserQuota).documentsCount || 0 : 0;
      const nextUserBytes = Math.max(0, curUserBytes + clampedBytes);
      const nextUserDocs = Math.max(0, curUserDocs + clampedDocs);

      if (!userSnap.exists()) {
        tx.set(userQuotaRef, {
          ownerId: params.ownerId,
          storageBytes: nextUserBytes,
          documentsCount: nextUserDocs,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(userQuotaRef, {
          storageBytes: nextUserBytes,
          documentsCount: nextUserDocs,
          updatedAt: serverTimestamp(),
        });
      }

      const curGlobalBytes = globalSnap.exists()
        ? (globalSnap.data() as GlobalUsage).totalStorageBytes || 0
        : 0;
      const curGlobalDocs = globalSnap.exists()
        ? (globalSnap.data() as GlobalUsage).totalDocuments || 0
        : 0;
      const nextGlobalBytes = Math.max(0, curGlobalBytes + clampedBytes);
      const nextGlobalDocs = Math.max(0, curGlobalDocs + clampedDocs);

      if (!globalSnap.exists()) {
        tx.set(globalRef, {
          totalStorageBytes: nextGlobalBytes,
          totalDocuments: nextGlobalDocs,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(globalRef, {
          totalStorageBytes: nextGlobalBytes,
          totalDocuments: nextGlobalDocs,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    console.warn('Aviso ao atualizar contador de armazenamento:', error);
  }
}

// Verifica se uma nova criação/upload cabe nas cotas gratuitas configuradas
export async function assertFreeQuotaAvailable(params: {
  uid: string;
  incomingBytes: number;
  isNewDocument: boolean;
  isUpload: boolean;
}): Promise<FreeTierConfig> {
  const config = await getFreeTierConfig();
  if (!config.protectionEnabled) {
    return config;
  }

  if (params.incomingBytes > config.maxFileSizeBytes) {
    throw new Error(
      `Este item excede o limite gratuito de ${Math.round(config.maxFileSizeBytes / 1024)} KB por arquivo.`,
    );
  }

  const [userQuota, globalUsage, dailyUsage] = await Promise.all([
    getUserQuota(params.uid),
    getGlobalUsage(),
    getDailyUsage(),
  ]);

  if (dailyUsage.writesCount >= config.dailyWriteSoftCap) {
    throw new Error(
      'Modo proteção gratuito ativado: o limite seguro diário de gravações foi atingido. Tente novamente após o reinício diário (meia-noite PT).',
    );
  }
  if (dailyUsage.readsCount >= config.dailyReadSoftCap) {
    throw new Error(
      'Modo proteção gratuito ativado: o limite seguro diário de leituras foi atingido. Novas gravações foram pausadas para evitar custos.',
    );
  }
  if (params.isNewDocument && userQuota.documentsCount >= config.maxDocsPerUser) {
    throw new Error(
      `Você atingiu o limite gratuito de ${config.maxDocsPerUser} documentos por conta. Exclua um item antigo para liberar espaço.`,
    );
  }
  if (userQuota.storageBytes + params.incomingBytes > config.maxBytesPerUser) {
    throw new Error(
      `Espaço gratuito da sua conta insuficiente (${(config.maxBytesPerUser / (1024 * 1024)).toFixed(1)} MB). Exclua um documento para liberar espaço.`,
    );
  }
  if (globalUsage.totalStorageBytes + params.incomingBytes > config.maxGlobalBytes) {
    throw new Error(
      'O armazenamento gratuito global do CofreOnline atingiu o limite seguro configurado pelo administrador. Novos envios estão temporariamente pausados.',
    );
  }

  return config;
}

// Admin: recalcula o uso real direto da coleção documents (máx. 100 por chamada)
export async function recalculateGlobalUsageFromDocuments(): Promise<{
  totalStorageBytes: number;
  totalDocuments: number;
  affectedUsers: number;
}> {
  const snap = await getDocs(query(collection(db, 'documents'), limit(100)));
  const perUser = new Map<string, { bytes: number; count: number }>();
  let totalBytes = 0;
  let totalDocs = 0;

  snap.docs.forEach((d) => {
    const data = d.data() as { ownerId?: string; fileSize?: number };
    const size = Math.max(0, Number(data.fileSize) || 0);
    totalBytes += size;
    totalDocs += 1;
    if (data.ownerId) {
      const prev = perUser.get(data.ownerId) || { bytes: 0, count: 0 };
      perUser.set(data.ownerId, { bytes: prev.bytes + size, count: prev.count + 1 });
    }
  });

  await setDoc(doc(db, 'systemUsage', 'global'), {
    totalStorageBytes: totalBytes,
    totalDocuments: totalDocs,
    updatedAt: serverTimestamp(),
  });

  for (const [ownerId, info] of perUser.entries()) {
    await setDoc(doc(db, 'userQuotas', ownerId), {
      ownerId,
      storageBytes: info.bytes,
      documentsCount: info.count,
      updatedAt: serverTimestamp(),
    });
  }

  return { totalStorageBytes: totalBytes, totalDocuments: totalDocs, affectedUsers: perUser.size };
}

// Recalcula cota individual do usuário autenticado a partir dos próprios documentos
export async function syncMyUserQuotaFromDocs(uid: string): Promise<UserQuota> {
  const snap = await getDocs(
    query(collection(db, 'documents'), where('ownerId', '==', uid), limit(100)),
  );
  let bytes = 0;
  snap.docs.forEach((d) => {
    const data = d.data() as { fileSize?: number };
    bytes += Math.max(0, Number(data.fileSize) || 0);
  });
  const result: UserQuota = {
    ownerId: uid,
    storageBytes: bytes,
    documentsCount: snap.size,
  };
  await setDoc(doc(db, 'userQuotas', uid), {
    ...result,
    updatedAt: serverTimestamp(),
  });
  return result;
}

// Compressão gratuita de imagens no navegador via Canvas para caber na cota gratuita
export async function compressImageToLimit(file: File, maxBytes: number): Promise<File | null> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    return null;
  }
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao ler imagem para compressão.'));
      el.src = imgUrl;
    });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    let maxDim = 1400;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const quality = Math.max(0.35, 0.85 - attempt * 0.12);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
      if (blob && blob.size <= maxBytes) {
        const cleanName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
        return new File([blob], cleanName, { type: 'image/jpeg' });
      }
      maxDim = Math.round(maxDim * 0.78);
    }
    return null;
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}
