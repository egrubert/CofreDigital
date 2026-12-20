import type { Timestamp } from 'firebase/firestore';

export type AuthProviderKind = 'google' | 'password';
export type StorageKind = 'upload' | 'editor';
export type RuleType = 'NONE' | 'ALL' | 'SOME' | 'DATE';
export type RuleStatus = 'NONE' | 'PENDING' | 'RELEASED';
export type ActivityAction =
  | 'UPLOAD'
  | 'CREATE_NOTE'
  | 'UPDATE_NOTE'
  | 'SHARE'
  | 'REVOKE_SHARE'
  | 'CREATE_RULE'
  | 'RELEASE_RULE'
  | 'APPROVE'
  | 'DOWNLOAD'
  | 'DELETE';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  cpf: string;
  authProvider: AuthProviderKind;
  avatarUrl: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VaultDocument {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  title: string;
  storageKind: StorageKind;
  fileName: string;
  mimeType: string;
  fileSize: number;
  contentSummary: string;
  ruleType: RuleType;
  ruleStatus: RuleStatus;
  releaseAt: string;
  releaseAtTs?: Timestamp;
  requiredApprovals: number;
  approvedCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DocumentContent {
  ownerId: string;
  storageKind: StorageKind;
  contentHtml: string;
  fileBase64: string;
  mimeType: string;
  fileName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DocumentShare {
  id: string;
  documentId: string;
  ownerId: string;
  ownerName: string;
  documentTitle: string;
  storageKind: StorageKind;
  fileName: string;
  mimeType: string;
  fileSize: number;
  recipientEmail: string;
  recipientCpf: string;
  canView: boolean;
  canDownload: boolean;
  ruleType: RuleType;
  ruleStatus: RuleStatus;
  releaseAt: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RuleApproval {
  id: string;
  documentId: string;
  ownerId: string;
  ownerName: string;
  documentTitle: string;
  approverEmail: string;
  approverCpf: string;
  ruleType: 'ALL' | 'SOME';
  requiredApprovals: number;
  approved: boolean;
  approvedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ActivityLog {
  id: string;
  ownerId: string;
  actorId: string;
  actorName: string;
  documentId: string;
  action: ActivityAction;
  details: string;
  createdAt?: Timestamp;
}

export interface AdminAccount {
  uid: string;
  email: string;
  name: string;
  role: 'admin';
  createdAt?: Timestamp;
}

export interface FreeTierConfig {
  maxFileSizeBytes: number;
  maxDocsPerUser: number;
  maxBytesPerUser: number;
  maxGlobalBytes: number;
  dailyReadSoftCap: number;
  dailyWriteSoftCap: number;
  protectionEnabled: boolean;
  updatedAt?: Timestamp;
}

export interface UserQuota {
  ownerId: string;
  storageBytes: number;
  documentsCount: number;
  updatedAt?: Timestamp;
}

export interface GlobalUsage {
  totalStorageBytes: number;
  totalDocuments: number;
  updatedAt?: Timestamp;
}

export interface DailyUsage {
  dateKey: string;
  readsCount: number;
  writesCount: number;
  uploadsCount: number;
  updatedAt?: Timestamp;
}
