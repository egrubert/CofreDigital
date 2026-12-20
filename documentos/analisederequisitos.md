# Análise de Requisitos — CofreOnline

**Versão:** 1.0  
**Status:** Pronto / Alinhado à implementação atual  
**Premissa central:** Custo zero de infraestrutura (utilização exclusiva de cotas gratuitas).

---

## 1. Objetivo do Sistema

O **CofreOnline** é uma aplicação web de **acesso condicional a documentos**: permite guardar arquivos e notas digitais com segurança e definir regras claras para liberar o acesso a terceiros (imediato, por data programada ou mediante aprovação de responsáveis), operando dentro das cotas gratuitas do Firebase. Exemplos de uso incluem acordos entre sócios, advogado e cliente, contratos com prazo, apoio a cuidadores, documentos de emergência e planejamento familiar.

---

## 2. Escopo

### 2.1 Dentro do Escopo (v1.0)
- Autenticação via Google e e-mail/senha (Firebase Auth).
- Perfil do usuário (nome e CPF opcional).
- Upload de arquivos leves com compressão automática de imagens no navegador.
- Editor de texto rico para notas e documentos digitais.
- Compartilhamento por e-mail com controle de visualização e download.
- Regras de liberação: imediata (`NONE`), por data (`DATE`), todos aprovam (`ALL`) e quórum (`SOME`).
- Registro de atividades (auditoria).
- Painel administrativo com gestão de usuários, moderação de metadados, administradores e cotas gratuitas.
- Monitoramento, contabilização e bloqueio preventivo para permanência no plano gratuito.

### 2.2 Fora do Escopo (v1.0)
- Armazenamento de vídeos ou arquivos pesados em servidores pagos.
- Cobrança/assinaturas e gateway de pagamento.
- Reconhecimento legal/notarial automático com validade de cartório.
- Envio automático de e-mails transacionais por servidor pago (notificações externas).

---

## 3. Requisitos Funcionais (RF)

| Código | Requisito | Descrição | Prioridade | Status |
| --- | --- | --- | --- | --- |
| **RF-01** | Autenticação com Google | Permitir entrada e criação automática de perfil usando conta Google via popup seguro. | Alta | Implementado |
| **RF-02** | Autenticação por E-mail/Senha | Permitir cadastro, login e reenvio de link de confirmação de e-mail via Firebase Auth (sem senhas em texto puro no banco). | Alta | Implementado* |
| **RF-03** | Gestão de Perfil | Permitir ao usuário visualizar e atualizar nome e CPF (formatado e validado) em `/profile`. | Média | Implementado |
| **RF-04** | Upload de Arquivos | Permitir envio de arquivos para o cofre pessoal com título opcional, respeitando o limite gratuito configurado (padrão `500 KB`). | Alta | Implementado |
| **RF-05** | Compressão Automática de Imagens | Comprimir automaticamente imagens acima do limite máximo usando Canvas no navegador antes do upload, informando a redução de tamanho. | Alta | Implementado |
| **RF-06** | Editor de Texto Rico | Permitir criar e editar notas/documentos digitais em `/editor` com sanitização HTML contra XSS e atualização do resumo e tamanho. | Alta | Implementado |
| **RF-07** | Listagem, Busca e Filtros | Exibir documentos próprios em `/documents` com busca por título/arquivo/resumo e filtro por status (`Todos`, `Sem regra`, `Pendentes`, `Liberados`). | Alta | Implementado |
| **RF-08** | Download e Exclusão em Cascata | Permitir baixar o conteúdo original/HTML e excluir um documento removendo também seu conteúdo, compartilhamentos e aprovações associadas. | Alta | Implementado |
| **RF-09** | Compartilhamento Controlado | Permitir compartilhar um documento com destinatários por e-mail (e CPF opcional) definindo permissões de visualizar e baixar, além de revogar acessos. | Alta | Implementado |
| **RF-10** | Regras de Liberação | Permitir configurar regras `NONE` (imediata), `DATE` (data/hora programada), `ALL` (todos os aprovadores) ou `SOME` (quórum mínimo). | Alta | Implementado |
| **RF-11** | Fluxo de Aprovações | Exibir solicitações de aprovação para o aprovador autenticado (com e-mail verificado), permitir registrar aprovação e consolidar liberação pelo titular. | Alta | Implementado |
| **RF-12** | Trilha de Auditoria | Registrar ações relevantes (`UPLOAD`, `CREATE_NOTE`, `UPDATE_NOTE`, `SHARE`, `REVOKE_SHARE`, `CREATE_RULE`, `RELEASE_RULE`, `APPROVE`, `DOWNLOAD`, `DELETE`). | Média | Implementado |
| **RF-13** | Exibição de Uso Gratuito | Exibir ao usuário barra compacta de espaço utilizado e quantidade de documentos frente aos limites gratuitos da conta. | Alta | Implementado |
| **RF-14** | Painel Administrativo | Disponibilizar `/admin` com métricas, lista de usuários, metadados de documentos, moderação/exclusão, gestão de administradores e logs globais. | Alta | Implementado |
| **RF-15** | Gestão de Cotas Gratuitas (Admin) | Exibir consumo global, leituras/escritas diárias (fuso PT), histórico de 7 dias, botão para recalcular uso real e formulário para editar limites e modo proteção. | Alta | Implementado |
| **RF-16** | Bloqueio Preventivo de Cota | Impedir novos envios/gravações quando limites por arquivo, por usuário, global ou diário forem atingidos (com modo proteção ativo). | Alta | Implementado |

*\*Requer ativar o provedor **E-mail/senha** em Authentication no Console do Firebase.*

---

## 4. Requisitos Não Funcionais (RNF)

| Código | Categoria | Descrição |
| --- | --- | --- |
| **RNF-01** | Custo / Sustentabilidade | Operar integralmente nas cotas gratuitas (Firestore Enterprise Spark + Firebase Auth + processamento no cliente), sem depender de faturamento ou Storage pago. |
| **RNF-02** | Segurança de Acesso | Aplicar princípio do menor privilégio em `firestore.rules`: negação por padrão, validação de tipos/tamanhos/campos permitidos e `email_verified == true` para acessos por e-mail. |
| **RNF-03** | Privacidade | Separar metadados (`documents/{docId}`) do conteúdo privado (`documents/{docId}/content/main`); impedir que administradores leiam conteúdos privados. |
| **RNF-04** | Proteção contra XSS | Sanitizar HTML criado no editor rico via `DOMParser` antes de persistir e antes de renderizar/exportar. |
| **RNF-05** | Eficiência de Cotas | Utilizar consultas limitadas (`limit(...)`), cache em memória para configuração gratuita (5 min), ausência de polling contínuo e ausência de gravações a cada tecla. |
| **RNF-06** | Atomicidade | Utilizar `runTransaction` na criação de perfil e atualização de contadores, e `writeBatch` na criação/exclusão conjunta de documento e conteúdo (validado com `existsAfter`/`getAfter`). |
| **RNF-07** | Usabilidade e Idioma | Interface responsiva (desktop e mobile), inteiramente em Português do Brasil (pt-BR), com feedbacks inline claros (sem `alert`/`confirm` nativos). |
| **RNF-08** | Manutenibilidade | Tipagem estrita em TypeScript, separação modular (`pages`, `components`, `contexts`, `lib`, `types`) e validação automatizada de regras com ESLint. |
| **RNF-09** | Observabilidade de Erro | Wrapper estruturado de erros do Firestore com contexto (`operationType`, `path`, `authInfo`) e `ErrorBoundary` na raiz da aplicação. |

---

## 5. Regras de Negócio (RN)

- **RN-01 (Custo Zero):** Novos envios são automaticamente recusados quando o modo proteção está ativo e qualquer limite seguro é atingido (por padrão 80% da cota grátis do Firestore).
- **RN-02 (Tamanho Máximo por Documento):** Nenhum arquivo enviado pode ultrapassar `512.000` bytes (500 KB) após eventual compressão, garantindo margem segura abaixo do limite de `1 MiB` por documento no Firestore.
- **RN-03 (E-mail Verificado):** Um usuário só visualiza documentos compartilhados com seu e-mail ou aprova liberações se o e-mail estiver verificado pelo provedor de autenticação.
- **RN-04 (Imutabilidade de Aprovação):** Uma aprovação registrada (`approved: true`) não pode ser revertida pelo aprovador.
- **RN-05 (Liberação por Data):** Enquanto a data definida em `releaseAtTs` não for alcançada (avaliada pelo relógio do servidor via `request.time`), o conteúdo privado permanece bloqueado ao destinatário pelas regras do banco.
- **RN-06 (Fuso de Reset Diário):** A contagem diária de leituras/escritas utiliza o fuso `America/Los_Angeles` (Pacífico), alinhado ao ciclo real de reinício gratuito do Firestore.
- **RN-07 (Administrador Inicial Protegido):** A conta administrativa principal é reconhecida por e-mail verificado nas regras de segurança, podendo vincular ou remover outros administradores em `/admins/{uid}`.

---

## 6. Modelo de Dados (Coleções Firestore)

| Coleção | Finalidade |
| --- | --- |
| `users/{userId}` | Dados cadastrais privados do usuário (`uid`, `name`, `email`, `cpf`, `authProvider`, `avatarUrl`). |
| `documents/{docId}` | Metadados leves do documento, status e configuração da regra de liberação. |
| `documents/{docId}/content/main` | Conteúdo privado (HTML sanitizado ou arquivo em base64 ≤ 500 KB). |
| `shares/{docId}__{emailKey}` | Permissões de compartilhamento vinculadas ao documento e destinatário. |
| `approvals/{docId}__{emailKey}` | Solicitações e registros de aprovação para regras `ALL`/`SOME`. |
| `activityLogs/{logId}` | Eventos de auditoria vinculados ao proprietário e ao documento. |
| `admins/{adminUid}` | Contas com privilégio administrativo (RBAC). |
| `systemConfig/freeTier` | Política dinâmica de limites do plano gratuito. |
| `userQuotas/{userId}` | Espaço ocupado e quantidade de documentos por usuário. |
| `systemUsage/global` | Totais globais de armazenamento e documentos. |
| `usageDaily/{YYYY-MM-DD}` | Contagem diária estimada de leituras, escritas e uploads (fuso PT). |

---

## 7. Critérios de Aceitação Principais

1. Usuário novo entra com Google, tem perfil criado uma única vez sem erro de permissão e acessa `/documents`.
2. Usuário envia arquivo ≤ 500 KB (ou imagem maior comprimida automaticamente), visualiza o item na lista e acompanha a atualização da barra de espaço gratuito.
3. Usuário cria e edita nota no editor rico; o HTML salvo é sanitizado e o download gera arquivo `.html` íntegro.
4. Destinatário com e-mail verificado só consegue ler/baixar o conteúdo quando a regra permitir (`NONE`, `RELEASED` ou data vencida).
5. Administrador acessa `/admin` → *Cotas Gratuitas*, recalcula o uso real, altera um limite seguro e vê o novo valor aplicado imediatamente em `/documents`.
6. Build (`npm run build`), checagem de tipos (`npm run lint`) e validação das regras (`npx eslint firestore.rules`) concluem sem erros.
