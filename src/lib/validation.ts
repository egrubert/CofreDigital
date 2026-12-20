// Constantes sincronizadas com firebase-blueprint.json e firestore.rules
export const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const CPF_REGEX = /^([0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})?$/;
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const MAX_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 200;
export const MAX_TITLE_LENGTH = 200;
export const MAX_FILENAME_LENGTH = 255;
export const MAX_SUMMARY_LENGTH = 240;
export const MAX_DETAILS_LENGTH = 300;
export const MAX_EDITOR_HTML_LENGTH = 250_000;
export const MAX_FILE_BASE64_LENGTH = 700_000;
export const MAX_UPLOAD_BYTES = 512_000; // 500 KB

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailKey(email: string): string {
  return normalizeEmail(email).replace(/[^a-z0-9]/g, '_');
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (
    normalized.length >= 3 &&
    normalized.length <= MAX_EMAIL_LENGTH &&
    EMAIL_REGEX.test(normalized)
  );
}

export function formatCpfInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export function isValidCpf(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return CPF_REGEX.test(trimmed);
}

export function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(value?: string | { toDate: () => Date } | Date | null): string {
  if (!value) return '—';
  let date: Date;
  if (typeof value === 'string') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value.toDate === 'function') {
    date = value.toDate();
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ruleTypeLabel(ruleType: string): string {
  switch (ruleType) {
    case 'ALL':
      return 'Todos devem aprovar';
    case 'SOME':
      return 'Quórum de aprovadores';
    case 'DATE':
      return 'Liberação por data';
    default:
      return 'Acesso imediato';
  }
}

export function ruleStatusLabel(ruleStatus: string): string {
  switch (ruleStatus) {
    case 'RELEASED':
      return 'Liberado';
    case 'PENDING':
      return 'Bloqueado (pendente)';
    default:
      return 'Sem bloqueio';
  }
}

export function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    UPLOAD: 'Upload de arquivo',
    CREATE_NOTE: 'Nota criada no editor',
    UPDATE_NOTE: 'Nota atualizada',
    SHARE: 'Documento compartilhado',
    REVOKE_SHARE: 'Compartilhamento revogado',
    CREATE_RULE: 'Regra de liberação definida',
    RELEASE_RULE: 'Documento liberado',
    APPROVE: 'Aprovação registrada',
    DOWNLOAD: 'Download realizado',
    DELETE: 'Documento excluído',
  };
  return labels[action] || action;
}

export function stripHtmlToText(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

// Sanitização segura via DOMParser para renderizar HTML do editor sem risco de XSS
export function sanitizeRichHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const allowedTags = new Set([
    'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'H2', 'H3', 'H4',
    'UL', 'OL', 'LI', 'BLOCKQUOTE', 'DIV', 'SPAN',
  ]);

  const cleanNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META'].includes(tag)) {
      return null;
    }
    if (!allowedTags.has(tag)) {
      const fragment = document.createDocumentFragment();
      el.childNodes.forEach((child) => {
        const cleaned = cleanNode(child);
        if (cleaned) fragment.appendChild(cleaned);
      });
      return fragment;
    }
    const safeEl = document.createElement(tag.toLowerCase());
    el.childNodes.forEach((child) => {
      const cleaned = cleanNode(child);
      if (cleaned) safeEl.appendChild(cleaned);
    });
    return safeEl;
  };

  const container = document.createElement('div');
  doc.body.childNodes.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned) container.appendChild(cleaned);
  });
  return container.innerHTML;
}
