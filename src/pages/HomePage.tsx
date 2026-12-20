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
          Guarde documentos e controle quando o acesso é liberado
        </h1>
        <p className="text-base sm:text-lg text-[#52606d] max-w-2xl mx-auto mb-8 leading-relaxed">
          Acesso condicional a documentos: mantenha arquivos e notas protegidos e defina
          exatamente quem recebe e sob qual regra — na hora, em uma data programada ou após
          aprovação de outras pessoas.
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

      {/* Os 3 blocos principais do CofreOnline */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <FolderLock className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Guarda Segura</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Envie arquivos até 500 KB ou crie notas diretamente no editor, com privacidade por
            conta e controle do espaço gratuito.
          </p>
        </article>

        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <Users className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Acesso por Destinatário</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Escolha quem pode visualizar ou baixar cada documento usando e-mail verificado e CPF
            opcional, podendo revogar quando quiser.
          </p>
        </article>

        <article className="bg-white border border-slate-200 rounded-lg p-7 text-center">
          <div className="w-11 h-11 mx-auto mb-4 rounded-md bg-slate-100 text-[#2c3e50] flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[#2c3e50] mb-2">Regras de Liberação</h2>
          <p className="text-sm text-[#52606d] leading-relaxed">
            Defina condições claras para liberar o acesso: imediato, em uma data específica, com
            aprovação de todos ou por quórum mínimo.
          </p>
        </article>
      </section>

      {/* Exemplos de uso amplos sem prender o produto a um único nicho */}
      <section className="bg-white border border-slate-200 rounded-lg px-6 sm:px-10 py-8">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-[#2c3e50]">Exemplos de uso</h2>
          <p className="text-sm text-[#52606d] mt-1">
            Uma única estrutura de guarda e liberação condicionada para diferentes situações.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Sócios e empresas</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Liberação de contratos ou procurações somente após aprovação conjunta dos sócios.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Advogados e clientes</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Entrega controlada de minutas, laudos e documentos sigilosos por data ou confirmação.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Contratos e prazos</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Disponibilização automática de anexos e aditivos na data previamente combinada.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Cuidadores e saúde</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Compartilhamento restrito de exames, receitas e contatos para quem presta apoio.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Documentos de emergência</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Instruções e registros essenciais acessíveis apenas quando os responsáveis aprovarem.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#2c3e50]">Planejamento familiar</h3>
            <p className="text-sm text-[#52606d] mt-1 leading-relaxed">
              Organização de informações e documentos importantes com liberação planejada.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
