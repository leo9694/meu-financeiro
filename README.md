# Meu Financeiro · Zod

**Dá para comprar um notebook este mês e ainda ficar com R$ 500 livres?** O Zod é o assistente de IA do Meu Financeiro. Ele consulta saldos e movimentações, compara formas de pagamento e mostra como cada escolha afeta o orçamento.

## Zod em ação

Nesta simulação, o usuário quer aproveitar um desconto no Pix, precisa cobrir R$ 680 em despesas e pede que o vale-alimentação fique fora do cálculo. O Zod compara três cenários e mostra o compromisso que o parcelamento deixa para os próximos meses.

![Chat do Zod comparando a compra de um notebook de R$ 1.200. Adiar deixa R$ 1.446,55 livres, pagar no Pix deixa R$ 306,55 e parcelar deixa R$ 1.046,55 neste mês.](docs/images/zod-simulacao.png)

*Captura da interface real com conversa simulada e dados fictícios. Os três saldos foram conferidos com o [simulador do aplicativo](server/agent-insights.ts), sem chamar a API da OpenAI.*

## Como o assistente funciona

O [Zod](server/agent.ts) integra a API Responses da OpenAI a ferramentas do servidor em Node.js. Ele recupera [trechos relevantes do histórico](server/agent-context.ts), consulta os dados do usuário no SQLite e usa o motor financeiro para calcular cenários. Uma simulação preserva o extrato.

Quando o pedido envolve uma mudança, como registrar uma compra, corrigir uma categoria ou agendar um lembrete, o Zod apresenta uma proposta. O usuário pode confirmar ou recusar. O servidor valida os dados e verifica a quem pertencem os registros antes de aplicar a alteração.

## O restante do aplicativo

O Meu Financeiro é uma PWA que reúne contas, cartões, benefícios, metas e despesas previstas. O extrato combina lançamentos manuais, arquivos importados e movimentações bancárias sincronizadas pela Pluggy. A conciliação procura compras já registradas para evitar duplicidades e mostra divergências entre o saldo informado e o bancário.

### Visão geral · como o app chegou aos R$ 2.126,55 disponíveis

O saldo inicial de R$ 1.000,00, somado à receita de R$ 1.250,00 e descontada a compra de R$ 123,45, resulta nos R$ 2.126,55 usados na simulação. Os R$ 250,00 do vale ficam separados.

![Visão geral com saldo livre de R$ 2.126,55, vale de R$ 250,00 e compra de mercado](docs/images/visao-geral.png)

### Extrato · transferências e saldos por conta

A transferência de R$ 200,00 entre contas próprias deixa R$ 1.926,55 no Banco Aurora e R$ 200,00 na Carteira Horizonte. O total de despesas continua em R$ 123,45.

![Extrato fictício com receita, transferência entre contas e compra de mercado](docs/images/extrato.png)

## Arquitetura e decisões técnicas

| Camada | Implementação |
| --- | --- |
| Interface | React 19, TypeScript, Vite, Tailwind CSS e Recharts. A PWA acessa rotas relativas em `/api`. |
| API | Node.js 24 e Fastify. [Contratos com Zod](server/contracts.ts), sessões por cookie e [rotas REST](API.md). |
| Persistência | SQLite via `node:sqlite`, com [migrações incrementais](server/migrations) aplicadas ao abrir o banco. |
| Regras financeiras | O [motor financeiro](server/finance.ts) usa centavos inteiros e partidas cuja soma é zero. A operação e sua auditoria são gravadas na mesma transação. |
| Integrações | O [assistente](server/agent.ts) usa a API Responses da OpenAI e ferramentas do servidor. A [conciliação](server/linked-balance.ts) compara o histórico local com a coleta bancária armazenada em SQLite. |

Compras no cartão entram na despesa na data da compra. Pagar a fatura, reservar dinheiro ou transferir entre contas próprias mantém o total de despesas. Lembretes, verificações bancárias e relatórios automáticos dependem do processo Node.js em execução e da configuração de cada recurso.

## Onde ficam os dados

| Destino | Dados e condições |
| --- | --- |
| Navegador | Preferências da interface, cookie de sessão e recursos estáticos da PWA. Arquivos compartilhados com o app podem passar pelo IndexedDB. |
| Servidor do app | Contas, movimentos, documentos importados, conversas e memórias ficam no ambiente do servidor. Com a configuração local abaixo, ele roda no próprio computador. Se hospedado em outra máquina, os dados enviados pelo navegador saem do dispositivo. |
| OpenAI, opcional | O chat pode enviar mensagens, anexos, trechos de histórico, memórias e resultados de consultas financeiras. A análise de documentos e o relatório automático, se habilitado, também podem enviar conteúdo. O app usa `store: false` nas solicitações de análise e conversa. |
| Pluggy, opcional | O servidor consulta conexões autorizadas, saldos e movimentações. As classificações feitas no app ficam no banco local. |
| Web Push, opcional | Com permissão e configuração VAPID, o serviço de push do navegador transporta notificações que podem incluir detalhes de lembretes e avisos bancários. |

CSV e OFX são processados no servidor do app. PDFs passam por extração local de texto. Imagens e documentos sem estrutura reconhecida podem exigir envio à OpenAI quando o usuário solicita a análise. Para experimentar sem serviços externos, use os formulários ou um CSV fictício e mantenha as integrações desativadas.

## Executar localmente

Use **Node.js 24.11 ou superior** e npm em uma cópia limpa, sem credenciais herdadas, banco anterior ou arquivos pessoais. Na raiz do projeto, em PowerShell, instale as dependências do lockfile e crie a configuração somente se ainda não existir.

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

O [exemplo de configuração](.env.example) mantém as integrações comentadas. A configuração mínima para uma demonstração local é

```dotenv
HOST=127.0.0.1
PORT=3001
DATA_DIR=./data
```

Compile a PWA e inicie a API e a interface no mesmo processo.

```sh
npm run build
npm start
```

Abra [o aplicativo local](http://127.0.0.1:3001) no mesmo computador. No primeiro acesso, crie um usuário fictício com senha de pelo menos 12 caracteres. O servidor cria `data/finance.sqlite` por padrão. Para desenvolvimento com recarga, use `npm run dev` e acesse [o Vite](http://127.0.0.1:5173). O proxy de desenvolvimento espera a API na porta 3001.

## Testes e validação

Use uma cópia sem `.env` pessoal e com as variáveis de integração ausentes. Para a primeira execução do Playwright, instale o Chromium com `npx playwright install chromium` se necessário.

```sh
npm test
npm run build
npm run test:e2e
```

- [Moeda e datas](tests/locale.test.ts) verificam conversão de BRL para centavos, sinal e a virada de ano em `America/Cuiaba` na interface e na API.
- [Motor financeiro](tests/finance.test.ts) cobre partidas, cartões, reservas, conciliação e importações.
- [API](tests/api.test.ts) simula integrações e verifica o reenvio de um depósito, a chegada do mesmo Pix pelo banco e a divergência após ajuste manual. [Testes do agente](tests/agent.test.ts) exercitam consultas, propostas e confirmações.
- [Playwright](tests/e2e/main.spec.ts) usa a interface compilada com um [servidor de teste](tests/e2e-server.ts) em `127.0.0.1:3108` e SQLite temporário. Inclui telas móveis, importação e consistência entre extrato e relatório.

## Limitações

- A última coleta pode estar defasada. Com a integração configurada, o servidor verifica a versão bancária ao iniciar e a cada 15 minutos. A disponibilidade de novos dados depende do provedor.
- A conciliação usa conta, data, direção, valor e descrição. Quando sobra um único par candidato, também pode usar indícios de Pix ou estabelecimento. Compras semelhantes ou datas divergentes exigem conferência.
- Instalar a PWA permite armazenar a interface em cache. Consultar e gravar dados exige acesso ao servidor. O arquivo SQLite precisa de proteção no sistema operacional. A criptografia dos backups depende da chave configurada ou do arquivo `DATA_DIR/.vault`.
- Os testes simulam a IA e o banco. Eles verificam o fluxo da aplicação e não medem a precisão do modelo, a entrega de notificações ou a disponibilidade de serviços externos.
