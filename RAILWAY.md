# Pôr a app online no Railway

## 1. Criar o serviço

1. Entrar em https://railway.com com a conta GitHub.
2. **New Project**, **Deploy from GitHub repo**, escolher `estudio-app`. Se não aparecer, dar ao Railway acesso ao repositório.
3. A primeira publicação falha com a mensagem "Falta o volume". É normal: é a proteção contra perda de dados.

## 2. Adicionar o disco

Botão direito na área do projeto, **Volume**, escolher o serviço `estudio-app` e indicar o caminho `/data`.

## 3. Preencher as variáveis

No serviço, separador **Variables**:

| Variável | Valor |
|---|---|
| `STUDIO_NAME` | Nome do estúdio |
| `ADMIN_EMAIL` | Email com que vais entrar como administração |
| `ADMIN_PASSWORD` | Palavra-passe com pelo menos 8 caracteres |
| `RESEND_API_KEY` | Chave do Resend (passo 5; pode ficar para depois) |
| `MAIL_FROM` | `Nome do Estúdio <marcacoes@oteudominio.pt>` (junto com a chave) |

Não é preciso definir `PORT` nem `DB_PATH`.

## 4. Criar o endereço

1. **Settings**, **Networking**, **Public Networking**, **Generate Domain**.
2. Em **Settings**, **Healthcheck Path**, escrever `/saude`.
3. Publicar as alterações (**Deploy**).
4. Abrir o endereço, entrar com a conta de administração e apagar `ADMIN_PASSWORD` das variáveis.

Se usares um domínio próprio, define também `APP_URL`, por exemplo `https://marcacoes.oteudominio.pt`. É o endereço usado nos emails.

## 5. Ligar o email

Os planos Free, Trial e Hobby do Railway bloqueiam SMTP, por isso a app envia pelo Resend.

1. Criar conta em https://resend.com e adicionar o domínio do estúdio (o Resend mostra os registos DNS a criar).
2. Criar uma chave de API e colocá-la em `RESEND_API_KEY`, com o remetente em `MAIL_FROM`.
3. Na app, usar "Esqueci-me da palavra-passe" para confirmar que o email chega.

Sem isto a app funciona, mas não saem confirmações nem links de recuperação.

## 6. Cópias de segurança

No volume, separador **Backups**, ativar uma cópia diária. Não vem ligada por defeito.

## A saber

- Usar uma só instância (sem réplicas).
- Cada alteração enviada para `main` é publicada automaticamente, com uma breve interrupção.
