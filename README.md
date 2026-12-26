# App de marcações: Pilates e treino personalizado

Aulas de grupo e individuais, com contas de cliente, instrutor e administração.

## Experimentar

Precisa do Node.js 22.13 ou mais recente.

```bash
npm install
```
```bash
npm run demo
```
```bash
DB_PATH=./data/demo.db npm start
```

Abrir http://localhost:3000. Palavra-passe de todas as contas: `demo1234`

- `ana@demo.pt`: aluna
- `sofia@demo.pt`: instrutora
- `admin@demo.pt`: administração

Não uses a base de dados de demonstração em produção.

## Pôr online

- **Num computador Windows sempre ligado, sem mensalidade:** [windows/LEIA-ME.txt](windows/LEIA-ME.txt)
- **No Railway:** [RAILWAY.md](RAILWAY.md)

Noutro alojamento: usar o `Dockerfile` com um disco persistente em `/data` e uma só instância, e definir as variáveis de `.env.example`.

## Publicar uma versão

Os computadores com Windows vão buscar as versões ao repositório público `ADDEVO/estudio-app-versoes`, que só tem uma fotografia deste código, sem histórico.

1. Aumentar `numero` e acertar `data` em `versao.json`.
2. Copiar os ficheiros deste repositório para o `main` do público (`git archive HEAD | tar x -C ../estudio-app-versoes`).
3. Lá, o GitHub corre todos os testes, incluindo a instalação e a atualização num Windows real. Só publica se passarem.

Cada computador instala a versão na noite seguinte. Alterações ao próprio instalador (`windows/`) ou à versão do Node.js só chegam quando alguém volta a correr o INSTALAR.

## O que tem

- **Clientes:** início com a próxima aula e a semana, objetivo e semanas seguidas a treinar, um só calendário com o histórico e com as aulas abertas, lista de espera com posição, histórico de treinos e perfil (dados, lembretes, email, palavra-passe, descarregar dados, apagar conta).
- **Instrutores:** calendário da semana só com as suas aulas, criar aulas, presenças e ficha de cada cliente (sem preços).
- **Administração:** o mesmo para todos os instrutores, clientes ativos e não ativos, planos com preço por pessoa, página de instrutores, mais definições do estúdio (morada, contactos, cor, regras).
- **Packs e mensalidades:** a administração cria e edita o que vende; o aluno pede na app e o estúdio ativa e regista o pagamento. As aulas são descontadas ao marcar e devolvidas ao cancelar. Não há pagamento online nem faturação.
- **Clientes sem conta:** a administração cria a ficha (nome, email, telemóvel) e associa-a às aulas. A pessoa recebe um convite por email para criar conta. Até lá aparece na agenda com outra cor. Cada pessoa tem um número.
- Lembrete por SMS 24 horas antes da aula, só com a Twilio configurada. Quem é inscrito a menos de 24 horas não recebe.
- Lembretes por email, só com o email configurado: pelo menos 24 horas antes, e sempre 12 horas antes do prazo para cancelar.

## Regras

- Uma aula individual tem sempre um só lugar; "horários seguidos" cria vários de uma vez.
- Aula cheia: lista de espera. Se alguém cancela dentro do prazo, entra o primeiro da lista. Depois do prazo, a vaga fica para quem a marcar primeiro.
- O professor só gere as suas aulas; a administração gere todas.
- O professor regista "Treino realizado" ou "Faltou" depois de a aula começar. Em Definições pode permitir-se que o aluno também o faça.

- Aulas fixas repetem-se todas as semanas sem fim: a app tem sempre 12 semanas criadas, com quem tem lugar fixo. Mudar uma aula pode valer só para essa semana ou para as seguintes.
- Uma mensalidade vale até ao fim do mês e renova-se no dia 1; a do mês seguinte é criada, por pagar, a partir do dia 25.
- Um pack tem N aulas e uma validade; uma mensalidade pode ter um máximo de pessoas por aula, ou sem limite de aulas por semana. Podem servir só para uma modalidade ou tipo de aula.
- Se houver mais do que um válido, usa-se primeiro a mensalidade e depois o pack que acaba mais cedo.
- Em Planos escolhe-se se é obrigatório ter pack para marcar (por defeito, não) e se uma falta conta como aula usada (por defeito, sim).

## Código

`src/logic.js` regras de marcação · `src/app.js` rotas · `src/packs.js` packs e mensalidades · `src/ui.js` calendário e peças comuns · `src/views.js` páginas do aluno · `src/views-equipa.js` páginas da equipa · `src/db.js` base de dados · `npm test` testes
