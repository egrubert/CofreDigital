# CFD-XXXX — Título da tarefa

- Estado: PENDENTE | EM_EXECUCAO | EM_REVISAO | CONCLUIDA | BLOQUEADA
- Proprietário/aprovador: Edinho
- Coordenação: <instância e família do modelo, autodeclarada>
- Executor: <instância e família do modelo, autodeclarada>
- Revisor independente: <instância distinta do executor e da coordenação; família do modelo, autodeclarada>
- Commit-base: <SHA integral>
- Risco: <baixo | médio | alto, com motivo em uma linha>
- Escopo e caminhos permitidos: <lista fechada>
- Proibições: <o que não tocar; por padrão: deploy.sh 3.0, segredos, dados pessoais>
- Critérios de aceite: <verificáveis, um por linha>
- Ligação Deploy 4.0: <planId/planHash ↔ runId, ou n/a sem deploy>
- Próximo passo: <responsável + gatilho que destrava>

## Eventos (append-only; correção é evento novo, falha não se apaga)

### CLAIM — <data/hora UTC>
Executor, commit-base, caminhos reivindicados e prazo do claim. Claim é sinalização de posse, não lock técnico.

### DELIVERY — <data/hora UTC>
Commit entregue, arquivos alterados, verificações executadas com evidência, não verificados, limitações e próximo passo. Entrega não é aprovação.

### REVIEW — <data/hora UTC>
Revisor com contexto limpo (só diff e critérios), commit revisado, veredito (APROVAR | APROVAR COM RESSALVAS | REPROVAR) e achados A (impede, com consequência demonstrada e passo reproduzível), B (corrige no ciclo) e C (futuro).

### DECISÃO DO PROPRIETÁRIO — <data/hora UTC>
Aprovação, rejeição ou override com justificativa. Só este evento autoriza merge ou operação reservada.

## Métricas

- Transportes de conteúdo pelo proprietário: <contagem>
- Minutos totais do proprietário (autorreportado): <minutos>
- Ciclos de retrabalho após REVIEW: <contagem>
- Bloqueios e falhas de aceitação: <contagem e duração, se houver>
- Tempo em revisão: derivado dos timestamps de DELIVERY e REVIEW.
