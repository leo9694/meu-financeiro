# API REST

Base `/api`. Utilize JSON por padrão. Sessões usam o cookie HttpOnly `finance_session`. Mutações exigem `X-Finance-Client: 1` e uma origem permitida quando o cliente envia `Origin`. Chaves de registro são UUIDs, valores monetários são inteiros em centavos e datas são ISO `YYYY-MM-DD` no fuso do aplicativo. Erros retornam `{ "error": "mensagem" }`.

## Rotas

| Fluxo | Método e caminho |
| --- | --- |
| Saúde e sessão | GET `/health`, GET `/auth/status` |
| Administrador inicial | POST `/auth/setup` com `username`, `name`, `password` e `setupToken` quando configurado |
| Login e saída | POST `/auth/login`, POST `/auth/logout` |
| Senha em loopback | POST `/auth/local` com `password`, quando o acesso local por senha estiver configurado |
| Alterar senha | POST `/auth/password` com `oldPassword` e `password` |
| Consultas financeiras | GET `/dashboard`, `/accounts`, `/cards`, `/benefits`, `/goals`, `/budgets`, `/alerts` |
| Recursos cadastrais | GET / POST `/resources/:resource`, PUT `/resources/:resource/:id` |
| Extrato | GET / POST `/transactions`, PATCH `/transactions/:id`, POST `/transactions/:id/reverse`, GET `/transactions/:id/installments` |
| Contas | POST `/accounts/:id/archive`, POST `/accounts/:id/reconcile`, GET `/accounts/:id/snapshots` |
| Aportes e retiradas | POST `/goals/:id/contributions` com `account_id`, `date`, `delta` assinado |
| Previsões | GET `/calendar`, POST `/plans/:id/realize` com `date` e `amount` opcional |
| Simulação | POST `/simulate` com `purchase`, `monthly`, `months`, `scenario` |
| Importação | GET `/imports`, POST `/imports`, GET `/imports/:id`, POST `/imports/:id/confirm` |
| Conversas | GET / POST `/agent/conversations`, GET `/agent/conversations/:id` |
| Mensagens | POST `/agent/conversations/:id/message` com `text`, devolve eventos SSE |
| Propostas | POST `/agent/actions/:id` com `approved` booleano |
| Memória | GET / POST `/resources/memories`, PUT `/resources/memories/:id`, DELETE `/memories/:id` |
| Preferências e uso | GET / PUT `/settings`, GET `/usage`, POST `/onboarding` |
| Alertas push | GET / POST / DELETE `/push` |
| Auditoria | GET `/audit`, POST `/audit/:id/undo` |
| Dados | GET `/export?format=pdf|csv|json|full`, GET / POST `/backup` |

`:resource` aceita `accounts`, `cards`, `goals`, `budgets`, `plans`, `categories`, `rules`, `memories` e `alert_rules`. Os contratos ficam em `server/contracts.ts`.

## Filtros e exemplos

Dashboard, calendário, extrato e exportação aceitam `period=week|month|cycle|quarter|year|custom`, `ref`, `from`, `to`, `account_id`, `card_id`, `category_id`, `kind` e `origin`. Extrato aceita `limit` de 1 a 100 e `offset`.

Para criar despesa, envie `{"kind":"expense","account_id":"UUID","description":"Padaria","date":"2026-12-09","amount":1250}`. Transferência usa `kind: "transfer"` e `target_id`. Pagamento de fatura usa `kind: "invoice_payment"`, `target_id` apontando para a conta de crédito e `invoice` no formato `YYYY-MM`. Parcelamento usa `kind: "credit"` e `installment_count`.

Para preparar uma importação, envie multipart com `account_id` e até quatro arquivos ou JSON com `account_id` e `text`. A confirmação recebe `{"reconcile":false,"choices":[{"id":"UUID","accept":true}]}`, com uma escolha por candidato. É possível incluir `category_id` e `schedule_key` compatíveis. A repetição do mesmo arquivo devolve o lote já existente.

SSE envia `delta`, `chart`, `proposal`, `done` e `error` com valores JSON. Use o identificador da proposta na rota de ações para aceitar ou recusar.

## Consulta bancária pelo Open Finance

As rotas usam a sessão do app e a conexão definida no servidor. A consulta só está disponível para `PLUGGY_OWNER`.

| Rota | Resultado |
|---|---|
| GET `/api/banking` | Contas e saldos salvos e hora da última coleta de cada vínculo. |
| GET `/api/banking/statement?accountId=UUID&from=AAAA-MM-DD&to=AAAA-MM-DD` | Extrato salvo com totais do período. Use `nextOffset` como `offset` na página seguinte. |
| POST `/api/banking/refresh` | Verifica a versão da coleta quando a última verificação tem pelo menos uma hora. Busca contas e transações só quando uma versão nova está disponível. |
| POST `/api/banking/links` | Valida e vincula um `itemId` da aplicação Pluggy com um `label` informado pelo usuário. |
| PATCH `/api/banking/classification` | Grava a classificação local de uma movimentação bancária com o `editableId` e `changes`. A mudança pode incluir `category_name`, `behavior`, `note`, `treatment` e uma regra `monthly` com `pattern` e `match_amount`. |

Os valores monetários são inteiros em centavos, acompanhados de `currencyCode`. Nas transações, `direction` indica entrada ou saída. Os dados bancários são salvos em tabelas separadas do extrato manual. O agente consulta essas tabelas, e o vínculo de um banco proposto pelo agente exige confirmação.
