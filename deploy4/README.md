# DEPLOY 4.0 — DOCUMENTAÇÃO OFICIAL & IMPLEMENTAÇÃO

**Projeto:** CofreOnline *(referência histórica na especificação: CofreDigital)*  
**Versão da especificação:** 1.0  
**Versão implementada:** 4.0.0  
**Créditos:** criado por ChatGPT, analisado por Muse, Claude e Gemini; implantado e revisado por Gemini.  
**Estado:** Implementado com núcleo isolado (Deploy 3.0 mantido intocado).

---

## 1. Alinhamento com o Ambiente Real do CofreOnline

O Deploy 4.0 usa **exatamente o mesmo ambiente real** do `deploy.sh` (v3.0), sem criar ambiente paralelo e sem alterar o v3.0:

| Recurso | Valor real |
| --- | --- |
| Script v3.0 (intacto) | `/deploy.sh` |
| Pasta da aplicação | `/opt/cofreonline` |
| Lock compartilhado (`flock`) | `/var/lock/cofreonline-deploy.lock` |
| Container / Imagens | `cofreonline`, `cofreonline:current`, `cofreonline:previous` |
| Proxy modular Caddy | `/etc/caddy/sites/cofreonline.caddy` |
| Chaves compartilhadas em `.env` | `PORT`, `BIND_ADDR`, `NODE_MAX_OLD_SPACE_MB`, `USE_DUCKDNS`, `APP_DOMAIN` |
| Núcleo privilegiado 4.0 | `/usr/local/lib/cofreonline-deploy4` (`root:root`) |
| Config e chaves públicas | `/etc/cofreonline-deploy4` (`0700` `root:root`) |
| Estado/planos/nonces | `/var/lib/cofreonline-deploy4` (`0700` `root:root`) |
| Auditoria append-only | `/var/log/cofreonline-deploy4/audit.jsonl` (`0600` `root:root`) |

> **Firebase (`firestore.rules` e Console):** alterações nas regras de segurança do Firestore e no Console do Firebase ficam **fora** do escopo dos agentes e permanecem exclusivas do proprietário.

---

## 2. Objeções Técnicas (3.1 a 3.5) Implementadas

- **3.1 — Proteção do núcleo privilegiado:** `deploy4/install-owner.sh` copia o núcleo para `/usr/local/lib/cofreonline-deploy4` pertencente a `root:root`, executado exclusivamente com `/usr/bin/python3 -I` e caminhos absolutos para binários (`git`, `docker`, `caddy`, `systemctl`, `ssh-keygen`). O `deploy-v4.sh` no repositório é apenas um launcher fino.
- **3.2 — Autenticação criptográfica de aprovações externas:** `approvals.py` vincula cada aprovação ao `planHash` (SHA-256 canônico), `nonce` único e expiração (`expiresAtTs`), bloqueia reutilização (anti-replay) e verifica assinaturas via `ssh-keygen -Y verify` (OpenSSH gratuito, namespace `cofreonline-deploy4-approval`) contra `/etc/cofreonline-deploy4/allowed_signers`.
- **3.3 — Limitação das alterações no Caddy:** `caddy_guard.py` aceita somente domínio válido e porta numérica (zero diretivas livres), mantém template mínimo em `/etc/caddy/sites/cofreonline.caddy`, faz backup, roda `caddy validate`, recarrega e restaura automaticamente a configuração anterior em caso de falha. Tokens DuckDNS ficam em `/etc/cofreonline-deploy4/secrets/` (inacessíveis aos agentes).
- **3.4 — Limites por agente:** `identities.py` e `approvals.py` aplicam `maxPending` (padrão 3 planos pendentes), `maxPerHour` (padrão 20 requisições/hora), expiração automática (`ttlSeconds`), revogação imediata e auditoria de tentativas negadas/excedentes.
- **3.5 — Estado global do serviço:** `state.py` calcula o estado efetivo real (`HEALTHY`, `DEGRADED`, `FAILED_AWAITING_DECISION`, `RECOVERING`) a partir de verificações ativas (`/healthz`, `/` com `#root`, fallback SPA `/documents` e HTTPS externo quando aplicável).

---

## 3. Instalação (Proprietário)

Tudo usa apenas **Python 3 (biblioteca padrão)**, **OpenSSH** e **flock** — zero pacotes pagos e ~20 MB de RAM para a API local.

```bash
chmod +x deploy-v4.sh deploy4/install-owner.sh
sudo ./deploy4/install-owner.sh
```

### Configurar aprovação externa via SSH (opcional, gratuito)
```bash
echo "edinho namespaces=\"cofreonline-deploy4-approval\" $(cat ~/.ssh/id_ed25519.pub)" | sudo tee -a /etc/cofreonline-deploy4/allowed_signers
```

### Criar identidade de agente
```bash
sudo cofreonline-deploy4 agent create agente-automacao --profile deployer --json
```
Guarde o token retornado (exibido uma única vez; no servidor fica salvo apenas o hash PBKDF2-SHA256 com salt).

### API local (opcional, nunca exposta direto à internet)
```bash
sudo cofreonline-deploy4 serve-api --host 127.0.0.1 --port 8787
# ou via Unix socket:
sudo cofreonline-deploy4 serve-api --unix-socket /run/cofreonline-deploy4/api.sock
```

---

## 4. Testes Automatizados Locais

```bash
python3 -m unittest discover -s deploy4/tests -v
```
