import { Link } from 'react-router-dom';
import { FolderLock, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function HomePage() {
  const { firebaseUser } = useAuth();

  return (
    <div className="py-4">
      {/* Bloco Hero preservando o layout original do CofreOnline */}
      <section className="bg-white border border-slate-200 rounded-lg px-6 sm:px-12 py-14 text-center mb-10">
        <h1 className="text-[clamp(2rem,4vw,3rem)] font-bold tracking-tight text-[#2c3e50] mb-4 max-w-3xl mx-auto">
          Guarde e compartilhe documentos com segurança
        </h1>
        <p className="text-base sm:text-lg text-[#52606d] max-w-2xl mx-auto mb-8 leading-relaxed">
          Proteja seus arquivos importantes e redija seu testamento digital com controle de acesso
          e liberação por aprovação múltipla ou data programada.
        </p>

        {firebaseUser ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/documents"
              className="px-6 py-3 text-sm font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md transition-colors whitespace-nowrap"
            >
              Acessar Meus Documentos
            </Link>
            <Link
              to="/editor"
              className="px-6 py-3 text-sm font-semibold text-white bg-[#2c3e50] hover:bg-[#1f2d3b] rounded-md transition-colors whitespace-nowrap"
            >
              Escrever no Editor
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/auth?tab=login"
              className="px-6 py-3 text-sm font-semibold text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md transition-colors whitespace-nowrap"
            >
              Entrar
            </Link>
            <Link
              to="/auth?tab=register"
              className="px-6 py-3 text-sm font-semibold text-white bg-[#2c3e50] hover:bg-[#1f2d3b] rounded-md transition-colors whitespace-nowrap"
            >
              Criar conta
            </Link>
          </div>
        )}
      </section>

      {/* Os 3 blocos de recursos do CofreOnline original */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <FolderLock className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Upload Seguro</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Envie arquivos até 500 KB ou crie documentos diretamente no editor digital com
            persistência protegida por conta.
          </p>
        </article>

        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <Users className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Compartilhamento Controlado</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Defina exatamente quem pode visualizar ou baixar cada documento por e-mail verificado
            e CPF opcional.
          </p>
        </article>

        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Liberação por Regras</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Exija aprovação de todos os responsáveis, um quórum mínimo ou agende uma data exata
            para liberar o acesso.
          </p>
        </article>
      </section>
    </div>
  );
}
