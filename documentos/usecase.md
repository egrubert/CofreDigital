# Casos de Uso — CofreOnline

**Versão:** 1.0  
**Status:** Pronto / Alinhado à implementação atual

---

## 1. Atores do Sistema

| Ator | Descrição |
| --- | --- |
| **Visitante** | Usuário não autenticado que acessa a página inicial ou a tela de login/cadastro. |
| **Titular (Proprietário)** | Usuário autenticado que armazena, edita, compartilha, define regras e exclui seus próprios documentos. |
| **Destinatário** | Usuário autenticado (com e-mail verificado) que recebe acesso a documentos compartilhados pelo Titular. |
| **Aprovador** | Usuário autenticado (com e-mail verificado) designado para aprovar a liberação de um documento sob regra `ALL` ou `SOME`. |
| **Administrador** | Usuário autorizado (`isAdmin()`) responsável pela governança, moderação de metadados e gestão das cotas gratuitas. |

---

## 2. Visão Geral dos Casos de Uso

```text
[Visitante]      ──> UC-01 Autenticar / Cadastrar Conta
[Titular]        ──> UC-02 Gerenciar Perfil
                 ──> UC-03 Enviar Arquivo (com compressão automática)
                 ──> UC-04 Criar / Editar Nota no Editor Digital
                 ──> UC-05 Buscar, Filtrar, Baixar e Excluir Documentos
                 ──> UC-06 Compartilhar Documento e Revogar Acesso
                 ──> UC-07 Configurar Regra de Liberação e Consolidar Status
                 ──> UC-08 Consultar Histórico de Atividades
[Aprovador]      ──> UC-09 Aprovar Liberação de Documento
[Destinatário]   ──> UC-10 Visualizar / Baixar Documento Compartilhado
[Administrador]  ──> UC-11 Gerenciar Usuários, Documentos e Administradores
                 ──> UC-12 Monitorar e Configurar Cotas Gratuitas
```

---

## 3. Especificação Detalhada

### UC-01 — Autenticar ou Cadastrar Conta
- **Ator principal:** Visitante.
- **Pré-condições:** Nenhuma.
- **Fluxo principal (Google):**
  1. Visitante acessa `/auth` e clica em entrar com Google.
  2. Firebase Auth autentica via popup e retorna o usuário com e-mail verificado.
  3. O sistema cria atomicamente o perfil em `users/{uid}` (caso seja o primeiro acesso).
  4. Visitante é redirecionado para `/documents`.
- **Fluxo alternativo (E-mail/senha):**
  1. Visitante preenche nome, e-mail, senha (e CPF opcional) no cadastro ou e-mail/senha no login.
  2. Sistema cria/autentica a conta no Firebase Auth e envia e-mail de confirmação no cadastro.
  3. Enquanto o e-mail não estiver confirmado, o app exibe aviso com botões *Reenviar link* e *Já confirmei*.
- **Pós-condição:** Sessão autenticada e perfil existente no Firestore.

---

### UC-02 — Gerenciar Perfil
- **Ator principal:** Titular.
- **Pré-condições:** Usuário autenticado.
- **Fluxo principal:**
  1. Usuário acessa `/profile`.
  2. Edita nome completo e/ou CPF (com máscara e validação de formato).
  3. Salva alterações em `users/{uid}` (e-mail, UID e provedor permanecem imutáveis).
- **Pós-condição:** Perfil atualizado com mensagem inline de confirmação.

---

### UC-03 — Enviar Arquivo ao Cofre
- **Ator principal:** Titular.
- **Pré-condições:** Usuário autenticado e dentro dos limites gratuitos (se modo proteção estiver ativo).
- **Fluxo principal:**
  1. Em `/documents`, usuário visualiza a barra **Espaço gratuito** (MB e número de documentos).
  2. Seleciona um arquivo e informa um título opcional.
  3. Sistema verifica se o arquivo excede o limite máximo (padrão `500 KB`).
     - Se for imagem acima do limite (exceto SVG), o sistema comprime automaticamente via Canvas no navegador e informa o tamanho reduzido.
  4. Sistema valida cotas (`assertFreeQuotaAvailable`): por arquivo, por usuário, global e diária.
  5. Grava metadados em `documents/{docId}` e conteúdo em `documents/{docId}/content/main` no mesmo lote atômico.
  6. Atualiza contadores de cota (`userQuotas`, `systemUsage/global`, `usageDaily`) e registra log `UPLOAD`.
- **Fluxos de exceção:**
  - *Arquivo não-imagem acima do limite:* exibe erro orientando reduzir o arquivo.
  - *Imagem que não cabe após compressão:* exibe erro pedindo imagem de menor resolução.
  - *Cota atingida (usuário, global ou diária):* bloqueia envio e informa o motivo claro ao usuário.
- **Pós-condição:** Documento listado no cofre e barra de uso atualizada.

---

### UC-04 — Criar ou Editar Nota no Editor Digital
- **Ator principal:** Titular.
- **Pré-condições:** Usuário autenticado.
- **Fluxo principal:**
  1. Usuário acessa `/editor` (ou `/editor?id={docId}` para editar nota existente).
  2. Informa título e redige conteúdo com formatação rica.
  3. Ao salvar, o sistema sanitiza o HTML (`sanitizeRichHtml`), gera resumo em texto puro e calcula o tamanho em bytes.
  4. Em criação, valida cota gratuita e grava metadados + conteúdo em lote atômico; em edição, valida apenas o acréscimo de bytes e sincroniza título em compartilhamentos/aprovações.
  5. Atualiza contadores de cota e grava log `CREATE_NOTE` ou `UPDATE_NOTE`.
- **Pós-condição:** Nota digital salva e disponível para compartilhamento ou download em `.html`.

---

### UC-05 — Buscar, Filtrar, Baixar e Excluir Documentos
- **Ator principal:** Titular.
- **Pré-condições:** Usuário autenticado com documentos no cofre.
- **Fluxo principal:**
  1. Usuário digita termo de busca e/ou seleciona filtro de status (`Todos`, `Sem regra`, `Pendentes`, `Liberados`).
  2. Para **baixar**, sistema busca `content/main`, gera o arquivo no navegador e registra log `DOWNLOAD`.
  3. Para **excluir**, usuário confirma inline (sem popup nativo); sistema remove compartilhamentos, aprovações, conteúdo e documento em lote atômico, devolve os bytes/contagem aos contadores gratuitos e registra log `DELETE`.
- **Pós-condição:** Download iniciado ou documento totalmente removido com espaço liberado.

---

### UC-06 — Compartilhar Documento e Revogar Acesso
- **Ator principal:** Titular.
- **Pré-condições:** Documento existente pertencente ao Titular.
- **Fluxo principal:**
  1. Usuário acessa `/documents/:id`.
  2. Informa e-mail do destinatário, CPF opcional e permissões (`Visualizar`, `Baixar`).
  3. Sistema cria ou atualiza o registro em `shares/{docId}__{emailKey}` sincronizado com a regra atual do documento e registra log `SHARE`.
  4. Para revogar, usuário remove o compartilhamento (registro excluído em `shares`) e grava log `REVOKE_SHARE`.
- **Pós-condição:** Destinatário passa a enxergar (ou perde acesso a) o item em *Compartilhados comigo*.

---

### UC-07 — Configurar Regra de Liberação e Consolidar Status
- **Ator principal:** Titular.
- **Pré-condições:** Documento existente pertencente ao Titular.
- **Fluxo principal:**
  1. Em `/documents/:id`, usuário escolhe o tipo de regra:
     - `NONE`: acesso imediato.
     - `DATE`: seleciona data e hora futuras (grava `releaseAt` e `releaseAtTs`).
     - `ALL`: informa lista de aprovadores (todos devem aprovar).
     - `SOME`: informa lista de aprovadores e quantidade mínima necessária.
  2. Sistema substitui aprovações antigas (se houver), atualiza o documento e sincroniza todos os compartilhamentos ativos no mesmo lote.
  3. Grava log `CREATE_RULE` (ou `RELEASE_RULE` se já liberado).
  4. Quando o Titular abre `/documents/:id`, o sistema verifica automaticamente se o quórum ou a data foram atingidos e consolida o status para `RELEASED`, sincronizando `shares`.
- **Pós-condição:** Regra ativa e aplicada tanto na interface quanto nas regras de segurança do Firestore.

---

### UC-08 — Consultar Histórico de Atividades
- **Ator principal:** Titular.
- **Pré-condições:** Documento existente pertencente ao Titular.
- **Fluxo principal:**
  1. Em `/documents/:id`, usuário visualiza a linha do tempo de auditoria ordenada da ação mais recente para a mais antiga.
- **Pós-condição:** Visibilidade completa sobre criações, compartilhamentos, aprovações e downloads.

---

### UC-09 — Aprovar Liberação de Documento
- **Ator principal:** Aprovador.
- **Pré-condições:** Conta autenticada com **e-mail verificado** igual ao `approverEmail` registrado na aprovação.
- **Fluxo principal:**
  1. Em `/documents`, na seção *Aprovações de Liberação*, o aprovador vê as solicitações vinculadas ao seu e-mail.
  2. Clica em **Aprovar Liberação**.
  3. Sistema marca `approved: true` e `approvedAt: serverTimestamp()` em `approvals/{id}` e grava log `APPROVE`.
  4. O status passa a aparecer como *Confirmado* (ação irreversível pelo aprovador).
- **Pós-condição:** Aprovação registrada e pronta para consolidação pelo Titular.

---

### UC-10 — Visualizar ou Baixar Documento Compartilhado
- **Ator principal:** Destinatário.
- **Pré-condições:** Conta autenticada com **e-mail verificado** e registro ativo em `shares`.
- **Fluxo principal:**
  1. Em `/documents`, seção *Compartilhados comigo*, o destinatário visualiza os itens compartilhados.
  2. Se o status for `NONE`, `RELEASED` ou a data programada já tiver passado (`request.time >= releaseAtTs`), pode abrir `/documents/:id` para visualizar e/ou baixar (conforme permissão `canDownload`).
  3. Caso contrário, o item aparece como *Bloqueado pela regra* e o Firestore nega leitura de `content/main`.
  4. Ao baixar, o sistema registra log `DOWNLOAD` na auditoria do documento.
- **Pós-condição:** Acesso seguro respeitando exatamente a regra definida pelo Titular.

---

### UC-11 — Administrar Usuários, Documentos e Administradores
- **Ator principal:** Administrador.
- **Pré-condições:** `isAdmin() == true` (e-mail principal verificado ou UID listado em `admins`).
- **Fluxo principal:**
  1. Acessa `/admin` e consulta totais gerais (usuários, documentos, compartilhamentos, aprovações).
  2. Na aba *Usuários*, visualiza cadastros e provedores de login.
  3. Na aba *Documentos*, consulta apenas metadados e pode excluir documentos em moderação (liberando cota do titular).
  4. Na aba *Administradores*, pode vincular sua conta (se administrador principal ainda não vinculado), promover outros usuários ou remover privilégios adicionais.
  5. Na aba *Atividades*, acompanha logs recentes do sistema.
- **Restrição de privacidade:** O Administrador não tem acesso ao conteúdo privado (`documents/{docId}/content/main`).

---

### UC-12 — Monitorar e Configurar Cotas Gratuitas
- **Ator principal:** Administrador.
- **Pré-condições:** `isAdmin() == true`.
- **Fluxo principal:**
  1. Acessa `/admin` → aba **Cotas Gratuitas**.
  2. Analisa as barras de consumo comparando uso atual vs. meta segura e limite oficial gratuito:
     - Armazenamento global (`800 MB` seguro / `1 GiB` grátis).
     - Leituras diárias (`40.000` seguro / `50.000` grátis).
     - Escritas diárias (`32.000` seguro / `40.000` grátis).
  3. Consulta a tabela com histórico dos últimos 7 dias (`usageDaily`).
  4. Opcionalmente clica em **Recalcular uso real** para recomputar `systemUsage/global` e `userQuotas` diretamente a partir dos documentos existentes.
  5. Ajusta a **Política do Plano Gratuito** (máx. KB por arquivo, máx. documentos/usuário, MB/usuário, MB global, metas diárias e liga/desliga do modo proteção) e salva em `systemConfig/freeTier`.
- **Pós-condição:** Nova política passa a valer imediatamente para todos os usuários do app.
