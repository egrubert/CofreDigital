import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import {
  checkIsAdminRecord,
  ensureUserProfile,
  getUserProfile,
  updateUserProfile,
} from '../lib/vaultService';
import type { UserProfile } from '../types/vault';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'edinho_grubert@msn.com';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  emailVerified: boolean;
  isAdmin: boolean;
  isBootstrappedAdmin: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    cpf: string;
  }) => Promise<void>;
  sendVerification: () => Promise<void>;
  refreshAuthState: () => Promise<void>;
  saveProfile: (updates: { name: string; cpf: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function mapAuthErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha inválidos.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar ou usar o Google.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/popup-closed-by-user':
      return 'A janela de login do Google foi fechada antes de concluir.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou o popup de login. Permita popups para continuar.';
    case 'auth/operation-not-allowed':
      return 'O provedor E-mail/Senha ainda não está ativado no console do Firebase. Ative em Authentication > Sign-in method > E-mail/senha ou entre com Google.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.';
    case 'auth/network-request-failed':
      return 'Falha de rede ao conectar à autenticação. Verifique sua conexão.';
    default:
      return error instanceof Error ? error.message : 'Não foi possível concluir a autenticação.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  const isBootstrappedAdmin = Boolean(
    firebaseUser?.emailVerified &&
      firebaseUser.email?.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL,
  );
  const isAdmin = isBootstrappedAdmin || hasAdminDoc;

  const loadOrCreateProfile = useCallback(async (user: User): Promise<UserProfile> => {
    const existing = await getUserProfile(user.uid);
    if (existing) return existing;
    const isGoogle = user.providerData.some((p) => p.providerId === 'google.com');
    return ensureUserProfile({
      uid: user.uid,
      name: user.displayName || user.email?.split('@')[0] || 'Usuário',
      email: user.email || '',
      cpf: '',
      authProvider: isGoogle ? 'google' : 'password',
      avatarUrl: user.photoURL || '',
    });
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setHasAdminDoc(false);
        setAuthReady(true);
        return;
      }
      try {
        const [loaded, adminExists] = await Promise.all([
          loadOrCreateProfile(user),
          checkIsAdminRecord(user.uid),
        ]);
        setProfile(loaded);
        setHasAdminDoc(adminExists);
      } catch (err) {
        console.error('Erro ao carregar perfil:', err);
        setProfile(null);
        setHasAdminDoc(false);
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, [loadOrCreateProfile]);

  const loginWithGoogle = useCallback(async () => {
    const result = await signInWithPopup(auth, googleProvider);
    const loaded = await loadOrCreateProfile(result.user);
    setFirebaseUser(result.user);
    setProfile(loaded);
  }, [loadOrCreateProfile]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const result = await signInWithEmailAndPassword(auth, email.trim(), password);
      const loaded = await loadOrCreateProfile(result.user);
      setFirebaseUser(result.user);
      setProfile(loaded);
    },
    [loadOrCreateProfile],
  );

  const registerWithEmail = useCallback(
    async (params: { name: string; email: string; password: string; cpf: string }) => {
      const result = await createUserWithEmailAndPassword(
        auth,
        params.email.trim(),
        params.password,
      );
      await updateProfile(result.user, { displayName: params.name.trim() });
      const created = await ensureUserProfile({
        uid: result.user.uid,
        name: params.name.trim(),
        email: params.email.trim(),
        cpf: params.cpf.trim(),
        authProvider: 'password',
        avatarUrl: '',
      });
      if (created.name !== params.name.trim() || created.cpf !== params.cpf.trim()) {
        await updateUserProfile(result.user.uid, {
          name: params.name.trim(),
          cpf: params.cpf.trim(),
        });
        created.name = params.name.trim();
        created.cpf = params.cpf.trim();
      }
      try {
        await sendEmailVerification(result.user);
      } catch (verifyErr) {
        console.warn('Aviso ao enviar verificação de e-mail:', verifyErr);
      }
      setFirebaseUser(result.user);
      setProfile(created);
    },
    [],
  );

  const sendVerification = useCallback(async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshAuthState = useCallback(async () => {
    if (!auth.currentUser) return;
    await reload(auth.currentUser);
    setFirebaseUser(auth.currentUser);
    const [loaded, adminExists] = await Promise.all([
      getUserProfile(auth.currentUser.uid),
      checkIsAdminRecord(auth.currentUser.uid),
    ]);
    if (loaded) setProfile(loaded);
    setHasAdminDoc(adminExists);
  }, []);

  const saveProfile = useCallback(
    async (updates: { name: string; cpf: string }) => {
      if (!auth.currentUser) throw new Error('Usuário não autenticado.');
      await updateUserProfile(auth.currentUser.uid, updates);
      if (updates.name.trim() && updates.name.trim() !== auth.currentUser.displayName) {
        await updateProfile(auth.currentUser, { displayName: updates.name.trim() });
      }
      setProfile((prev) =>
        prev ? { ...prev, name: updates.name.trim(), cpf: updates.cpf.trim() } : prev,
      );
    },
    [],
  );

  const logout = useCallback(async () => {
    await signOut(auth);
    setFirebaseUser(null);
    setProfile(null);
    setHasAdminDoc(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authReady,
        emailVerified: Boolean(firebaseUser?.emailVerified),
        isAdmin,
        isBootstrappedAdmin,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        sendVerification,
        refreshAuthState,
        saveProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  return ctx;
}
