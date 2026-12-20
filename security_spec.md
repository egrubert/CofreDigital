# Especificação de Segurança — CofreOnline (`firestore.rules`)

## 1. Invariantes de Dados
1. **Isolamento de PII**: Perfis em `users/{userId}` contêm `email` e `cpf` e só podem ser lidos/criados/atualizados pelo próprio `request.auth.uid == userId`. Nenhuma listagem pública de usuários é permitida.
2. **Propriedade Imutável**: Em `documents`, `documents/*/content`, `shares` e `approvals`, o campo `ownerId` deve corresponder a `request.auth.uid` na criação e é imutável em atualizações.
3. **Integridade de Identidade em E-mail**: Compartilhamentos (`shares`) e aprovações (`approvals`) consultados por destinatários/aprovadores exigem estritamente `request.auth.token.email_verified == true` e igualdade exata com o e-mail em minúsculas.
4. **Separação de Conteúdo**: O payload do documento (`documents/{docId}/content/main`) só é legível pelo proprietário ou por destinatário com concessão ativa em `shares/{docId}__{emailKey}` **e** com regra liberada (`NONE`, `RELEASED`, ou `DATE` com `request.time >= releaseAtTs`).
5. **Estado Terminal em Aprovações**: Um aprovador só pode atualizar seu próprio registro em `approvals` de `approved == false` para `approved == true`, sem alterar nenhum outro campo além de `approved`, `approvedAt` e `updatedAt`.

## 2. "Dirty Dozen" — 12 Payloads Maliciosos Esperados como `PERMISSION_DENIED`
1. Usuário autenticado lê `users/{outroUid}` (vazamento de PII/CPF).
2. Usuário tenta `list` em `/users` (raspagem de e-mails/CPFs).
3. Criação de `documents/{docId}` com `ownerId` diferente de `request.auth.uid` (spoofing de identidade).
4. Atualização de `documents/{docId}` injetando campo extra `isAdmin: true` (shadow update).
5. Criação de `documents/{docId}` com ID contendo caracteres inválidos ou 1500 caracteres (ID poisoning).
6. Criação de `documents/{docId}` com `createdAt` forjado no passado em vez de `request.time` (integridade temporal).
7. Usuário não verificado (`email_verified: false`) tenta ler `shares` com `recipientEmail` igual ao e-mail da vítima (email spoofing).
8. Destinatário tenta ler `documents/{docId}/content/main` enquanto `ruleStatus == 'PENDING'` (bypass de regra de liberação).
9. Destinatário tenta atualizar `shares/{shareId}` para mudar `canDownload: false` → `true` (escalada de privilégio).
10. Aprovador tenta atualizar `approvals/{approvalId}` depois que `approved == true` (reabertura de estado terminal).
11. Aprovador tenta atualizar `approvals/{approvalId}` com `approved: "sim"` (value poisoning de tipo).
12. Usuário cria `activityLogs/{logId}` com `actorId != request.auth.uid` ou tenta apagar um log de auditoria.
