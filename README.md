# CofreOnline

Aplicação web para **guardar documentos e definir regras para liberar o acesso** (*acesso condicional a documentos*), com foco em privacidade e **operação 100% gratuita**.

Pode ser utilizada em diferentes cenários: sócios e empresas, advogados e clientes, contratos com liberação por data, cuidadores e saúde, documentos de emergência ou planejamento familiar.

## Principais Funcionalidades

- **Autenticação segura:** login com Google (pronto para uso) e fluxo de e-mail/senha via Firebase Authentication (com verificação de e-mail obrigatória para compartilhamentos e aprovações).
- **Gestão de documentos:**
  - Upload de arquivos (até `500 KB`, com **compressão automática de imagens no navegador** antes do envio).
  - Editor de texto rico integrado para criar e editar notas e documentos digitais com sanitização segura contra XSS.
- **Compartilhamento controlado:** envio por e-mail (e CPF opcional) com permissões independentes de visualização e download.
- **Regras de liberação:**
  - `NONE`: acesso imediato aos destinatários.
  - `DATE`: liberação automática a partir de data/hora programada.
  - `ALL`: todos os aprovadores designados devem aprovar.
  - `SOME`: quórum mínimo configurado de aprovações.
- **Trilha de auditoria:** registro de uploads, edições, compartilhamentos, revogações, regras, aprovações, downloads e exclusões.
- **Proteção ativa do plano gratuito:**
  - Barra de uso individual em *Meus Documentos* (espaço e quantidade de documentos).
  - Painel administrativo (`/admin` → aba *Cotas Gratuitas*) com monitoramento global e diário, histórico dos últimos 7 dias, recálculo de uso real e política editável com travas automáticas antes de atingir 100% da cota grátis.
- **Privacidade administrativa:** administradores gerenciam usuários, metadados, moderação e cotas sem acessar o conteúdo privado dos documentos.

## Arquitetura e Tecnologias (100% Free)

| Camada | Tecnologia |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4 |
| Roteamento & Ícones | React Router 7, Lucide React |
| Banco de Dados | Cloud Firestore (Enterprise — plano gratuito Spark) |
| Autenticação | Firebase Authentication |
| Armazenamento de Arquivos | Base64 isolado em subcoleção do Firestore + compressão Canvas no navegador |

## Estrutura do Repositório

```text
├── AGENTS.md                        # Regras permanentes para agentes e devs
├── README.md                        # Visão geral e instruções do projeto
├── documentos/
│   ├── analisederequisitos.md       # Requisitos funcionais, não funcionais e regras
│   ├── usecase.md                   # Atores e casos de uso detalhados
│   └── futurasfuncionalidades.md    # Roadmap de melhorias gratuitas
├── firebase-blueprint.json          # Esquema das coleções e validações
├── firestore.rules                  # Regras de segurança do Firestore
├── security_spec.md                 # Especificação de segurança
└── src/
    ├── App.tsx                      # Rotas públicas, protegidas e admin
    ├── components/                  # Layout e ErrorBoundary
    ├── contexts/AuthContext.tsx     # Sessão e permissões
    ├── lib/                         # Firebase, vaultService, quotaService, validation
    ├── pages/                       # Páginas da aplicação
    └── types/vault.ts               # Tipagens TypeScript
```

## Rotas da Aplicação

- `/` — Página inicial institucional.
- `/auth` — Login e cadastro (Google ou e-mail/senha).
- `/documents` — Cofre pessoal, envio de arquivos, barra de espaço gratuito, aprovações pendentes e compartilhados comigo.
- `/documents/:id` — Detalhes, compartilhamento, configuração de regras de liberação e histórico de auditoria.
- `/editor` — Editor digital de notas e documentos.
- `/profile` — Perfil do usuário (nome e CPF).
- `/admin` — Painel administrativo (Usuários, Documentos, Cotas Gratuitas, Administradores e Atividades).

## Como Executar Localmente

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Certifique-se de que o arquivo `firebase-applet-config.json` está presente na raiz (ou configure seu próprio projeto Firebase gratuito).
3. Inicie em modo desenvolvimento:
   ```bash
   npm run dev
   ```
4. Verifique tipos e build de produção:
   ```bash
   npm run lint
   npm run build
   ```
5. Valide as regras de segurança do Firestore:
   ```bash
   npx eslint firestore.rules
   ```

> **Observação sobre login por e-mail/senha:** o login com Google funciona imediatamente. Para habilitar também contas com e-mail e senha, ative o provedor **E-mail/senha** em *Authentication → Sign-in method* no Console do Firebase.

## Deploy na Oracle Cloud Free Tier (Docker + Caddy HTTPS Modular)

O projeto já inclui `Dockerfile`, `docker-compose.yml`, `nginx.conf`, `.dockerignore` e `deploy.sh` **v3.0** — pronto para conviver com outros projetos na mesma VM (detecta porta livre automaticamente e usa `/etc/caddy/sites/cofreonline.caddy` sem sobrescrever outros domínios):

```bash
git clone https://github.com/edinhogrubert/cofreonline.git
cd cofreonline
chmod +x deploy.sh
sudo ./deploy.sh
```

Comandos rápidos após instalado:
- `sudo ./deploy.sh --update` — baixa atualizações, constrói com segurança e faz rollback automático se algo falhar.
- `sudo ./deploy.sh --rollback` — volta imediatamente para a versão anterior.
- `sudo ./deploy.sh --status` — mostra saúde do container, RAM/Swap, disco, porta, domínio e commit ativo.

Após o deploy:
1. Libere as portas **80** e **443** (e a porta escolhida, se acessar por IP direto) na *Ingress Rule (VCN)* da Oracle Cloud.
2. Adicione seu domínio/IP em **Firebase Console → Authentication → Settings → Authorized domains** para o login com Google funcionar normalmente.

### Deploy 4.0 (Híbrido para Automação por Agentes — Opcional)

Mantendo o `deploy.sh` (v3.0) **intacto** e exclusivo para uso manual, o repositório inclui o **Deploy 4.0** (`deploy-v4.sh` e pasta `deploy4/`), com núcleo isolado em Python 3 (`python3 -I`, 100% gratuito), lock compartilhado com o v3.0, identidades revogáveis, aprovações por terminal ou assinatura SSH (`planHash` + anti-replay), API estritamente local e Caddy modular restrito. Consulte [`deploy4/README.md`](./deploy4/README.md) e [`deploy4/AGENT_CONTRACT.md`](./deploy4/AGENT_CONTRACT.md).

## Gestão de Cotas Gratuitas

Por padrão, o aplicativo opera com **metas seguras em 80%** dos limites gratuitos do Firestore:

- Limite por arquivo: `500 KB` (imagens maiores são comprimidas no navegador).
- Limite por usuário: `15` documentos e `5 MB`.
- Limite global seguro: `800 MB` (abaixo de `1 GiB`).
- Meta diária segura: `40.000` leituras/dia e `32.000` escritas/dia (reset à meia-noite no fuso do Pacífico).

Todos esses parâmetros podem ser ajustados pelo administrador em `/admin` → **Cotas Gratuitas**.

## Documentação Complementar

- [Análise de Requisitos](./documentos/analisederequisitos.md)
- [Casos de Uso](./documentos/usecase.md)
- [Futuras Funcionalidades](./documentos/futurasfuncionalidades.md)
- [Guia para Agentes](./AGENTS.md)
