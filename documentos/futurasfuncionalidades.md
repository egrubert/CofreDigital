# Futuras Funcionalidades — CofreOnline

Este documento reúne ideias de evolução para o **CofreOnline** que agregam valor real aos usuários **mantendo a regra principal do projeto: 100% gratuito (sem necessidade de cartão ou plano pago)**.

---

## 1. Privacidade e Segurança Avançada (Processamento no Navegador)

- **Criptografia de ponta a ponta opcional (Web Crypto API):** criptografar notas e arquivos com AES-GCM direto no navegador usando senha/frase-secreta antes de salvar no Firestore. Custo: zero.
- **Exportação completa do cofre (Backup Pessoal):** botão em `/profile` para baixar todos os documentos próprios e metadados em um único arquivo JSON ou ZIP gerado no cliente (ex.: com biblioteca leve open source).
- **Código de verificação de integridade (SHA-256):** calcular e exibir o hash SHA-256 de cada arquivo/nota usando `crypto.subtle` para que o destinatário confirme que o conteúdo não foi alterado.
- **Bloqueio de tela por inatividade:** encerrar a visualização ou pedir confirmação após X minutos sem uso em computadores compartilhados.

---

## 2. Organização e Experiência do Usuário

- **Pastas ou categorias de documentos:** classificar itens em grupos como *Contratos*, *Saúde*, *Financeiro*, *Imóveis*, *Projetos* e *Anotações*, mantendo tudo como campo string leve em `documents/{docId}`.
- **Modelos por caso de uso (Editor Digital):** templates gratuitos e editáveis para mostrar os vários usos sem prender o app a um só (*Acordo entre Sócios*, *Entrega para Cliente*, *Checklist de Contrato*, *Orientações para Cuidadores*, *Registro de Emergência*).
- **Favoritos e notas com prazo de revisão:** marcar documentos críticos e exibir alerta suave no painel quando um documento importante não é revisado há mais de 1 ano.
- **Histórico de versões compacto:** guardar até as últimas 2 ou 3 versões de uma nota digital (respeitando o limite gratuito de espaço da conta).
- **Modo impressão / "Salvar como PDF" estilizado:** folha de estilo de impressão limpa no navegador para que o usuário gere PDFs organizados sem depender de servidor.

---

## 3. Evolução das Regras de Liberação e Painel do Destinatário

- **Painel do destinatário aprimorado:** visão dedicada e clara para quem recebe documentos ou solicitações de aprovação, mostrando o que está liberado, o que aguarda data e quais aprovações faltam (sem expor o conteúdo antes da liberação).
- **Check-in de confirmação periódica:** permitir que o titular defina um intervalo opcional (ex.: 90 dias); ao abrir o app ele confirma com 1 clique, e se passar do prazo aparece alerta para os aprovadores vinculados ao acessarem suas contas.
- **Mensagens personalizadas por destinatário:** incluir um texto curto de instrução/apresentação visível apenas para cada destinatário quando o documento for liberado.
- **Pré-visualização embutida de imagens e PDFs leves:** exibir imagem diretamente dentro de `/documents/:id` antes do download, usando a URL blob local gerada a partir do base64 já carregado.
- **Grupos de compartilhamento reutilizáveis:** permitir definir rapidamente listas de contatos autorizados (*Equipe*, *Família*, *Consultoria*, *Parceiros*) salvas na conta do titular para reutilizar em vários documentos.

---

## 4. Evolução do Controle de Cotas Gratuitas

- **Relatório de otimização de espaço para o usuário:** listar os documentos que mais consomem espaço da conta em `/documents`, ajudando o usuário a liberar espaço rapidamente quando se aproximar dos 80%.
- **Compactação extra de texto HTML no editor:** remover espaços redundantes/tags vazias antes de gravar para economizar bytes de escrita e armazenamento no Firestore.
- **Cache local inteligente (IndexedDB / persistência offline do Firestore):** reduzir ainda mais leituras repetidas de documentos já abertos e permitir leitura básica offline.
- **Alerta preventivo no painel Admin ao atingir 70%:** destaque visual discreto na aba *Cotas Gratuitas* indicando projeção de quantos dias ou uploads ainda restam dentro da cota gratuita.
- **Limpeza assistida de logs antigos:** ferramenta manual no `/admin` para exportar `activityLogs` antigos em CSV e removê-los em lote, recuperando espaço global gratuito.
- **Suporte opcional ao Google Drive do próprio usuário (futuro):** permitir salvar arquivos maiores diretamente no Google Drive pessoal do titular (usando a cota gratuita da própria conta Google do usuário), gravando no Firestore apenas o identificador e metadados do arquivo.

---

## 5. Acessibilidade, PWA e Instalação

- **Transformar em PWA instalável:** adicionar manifesto web, ícones e service worker básico (sem custo) para instalar o CofreOnline na tela inicial do celular ou computador.
- **Atalhos de teclado no Editor e Busca:** navegação mais ágil (`Ctrl+S` para salvar nota, `/` para focar na busca).
- **Tema de alto contraste / modo escuro opcional:** respeitar preferência do sistema ou escolha salva no `localStorage`.

---

## Critério para Priorizar Novas Ideias

Antes de implementar qualquer item acima, valide três perguntas:
1. Funciona **sem gerar custos** ou exigir ativar faturamento?
2. Mantém ou **reduz o consumo** de leituras, escritas e armazenamento no plano gratuito?
3. Preserva a **privacidade** e as regras rigorosas de segurança em `firestore.rules`?
