# Contrato de Agentes — CofreOnline Deploy 4.0

Guia objetivo para agentes de automação (local, SSH ou API local) que interagem com o **Deploy 4.0**.

## 1. Regras Invioláveis

- Nunca execute `deploy.sh` (v3.0 — exclusivo do proprietário).
- Nunca envie tokens em argumentos CLI; use a variável de ambiente `DEPLOY4_AGENT_TOKEN` ou o cabeçalho HTTP `Authorization: Bearer <agentId>:<token>`.
- Operações exclusivas do proprietário (bloqueadas com código `43`): `firewall`, `swap`, `docker-install`, `os-update`, `firestore-rules`, `firebase-console`, `caddy-apply`, `identity-manage`, `core-update`, `duckdns-secret`.
- Nenhuma etapa mutável executa sem **plano aprovado** pelo proprietário (terminal ou assinatura SSH vinculada ao `planHash`).
- **Rollback nunca é autônomo** — exige aprovação explícita ou `contingencyRollback: true` incluído no `planHash` assinado antes da publicação.

## 2. Perfis e Etapas Permitidas

| Perfil | Etapas permitidas | Solicita plano | Solicita proxy |
| --- | --- | --- | --- |
| `reader` | `preflight`, `status`, `smoke-test` | Não | Não |
| `deployer` | `preflight`, `status`, `git-sync`, `build-image`, `deploy-swap`, `smoke-test` | Sim | Não |
| `proxy_requester` | `preflight`, `status`, `smoke-test`, `proxy-request` | Sim | Sim |

## 3. Fluxo Padrão de Publicação por Agente

1. **Consultar etapas:** `deploy-v4.sh --json list`
2. **Checar saúde e pré-requisitos (somente leitura):**
   `DEPLOY4_AGENT_TOKEN=... deploy-v4.sh --agent-id agente-1 --json run --only preflight,status`
3. **Solicitar plano (não altera nada na VM):**
   `DEPLOY4_AGENT_TOKEN=... deploy-v4.sh --agent-id agente-1 --json plan --only git-sync,build-image,deploy-swap,smoke-test --contingency-rollback`
4. **Aguardar aprovação do proprietário:**
   - Terminal: `sudo cofreonline-deploy4 approve <planId>`
   - Externa (SSH): proprietário assina `signingMessage` com `ssh-keygen -Y sign -f ~/.ssh/id_ed25519 -n cofreonline-deploy4-approval` e envia via `approve --principal ... --signature-file ...` ou `POST /v1/approvals/external`.
5. **Executar plano aprovado (lock compartilhado com v3.0):**
   `DEPLOY4_AGENT_TOKEN=... deploy-v4.sh --agent-id agente-1 --json execute <planId>`

## 4. Endpoints da API Local (`127.0.0.1` ou Unix Socket)

- `GET /v1/health` — estado global público local (sem segredos).
- `GET /v1/steps` — lista etapas e contratos (Bearer).
- `GET /v1/status` — diagnóstico efetivo do serviço (Bearer).
- `GET /v1/plans` / `GET /v1/plans/<planId>` — planos do próprio agente (Bearer).
- `POST /v1/run-readonly` — `{ "steps": ["preflight", "smoke-test"] }` (Bearer).
- `POST /v1/plans` — `{ "steps": [...], "contingencyRollback": true, "proxyDomain": "...", "proxyPort": 3000 }` (Bearer).
- `POST /v1/plans/<planId>/execute` — executa plano aprovado (Bearer).
- `POST /v1/approvals/external` — `{ "planId": "...", "principal": "...", "signature": "..." }`.

## 5. Códigos de Saída Semânticos

| Código | Significado |
| --- | --- |
| `0` | Sucesso |
| `10` | Pré-requisito/disco/ambiente insuficiente |
| `20` | Conflito de porta |
| `30` | Configuração inválida (Firebase / Caddy) |
| `40` | Falha no build Docker ou subida do container |
| `43` | Proibido — operação exclusiva do proprietário / perfil insuficiente |
| `44` | Aprovação do proprietário obrigatória |
| `45` | Aprovação inválida, expirada, assinatura falsa ou replay |
| `46` | Limite de requisições ou planos pendentes excedido |
| `50` | Smoke test falhou |
| `60` | Lock compartilhado ocupado (ex.: Deploy 3.0 em execução) |
| `70` | Erro de validação de entrada |
| `90` | Erro interno |
