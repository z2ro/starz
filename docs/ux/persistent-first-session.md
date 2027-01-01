# Revisão UX — primeira sessão do universo persistente

## Auditoria anterior à implementação

Captura Chromium real em 1440×900 e 390×844, conta nova `ux_audit_5113077`.
Evidências locais: `tmp/ux-review/before/01-login.png` a `07-mobile.png` e DOM em
`observations.json`. Nenhum save existente foi alterado.

1. **Entrada / orientação — fraca:** registro funciona, mas o jogador cai no nome
   da conta e em uma grande ilustração sem objetivo imediato. Recursos só no HUD.
2. **Dashboard / construção — crítica:** página reúne quatro sistemas e fórmulas,
   obra inicial fica abaixo da dobra. “Ampliar” não explica o ganho; bloqueios de
   tecnologia, energia e trabalhadores só aparecem após tentativa na API.
3. **Pesquisa — crítica:** 32 seções extensas, categorias/effects em inglês,
   valores 0,08 sem tradução do resultado. Falta seleção + inspector e próxima ação.
4. **Estaleiro — regular:** preview forte e configuração real, mas mensagem diz
   que não há combate mesmo no universo persistente; duração ignora bônus orbital.
5. **Frotas — fraca:** inventário vazio acompanha “Modelo desconhecido”; link de
   missão aponta para a página longa. Missões usam códigos SURVEY/MOVE etc.
6. **Mapa — regular:** conhecimento e destinos reais, mas escolha não se conecta
   claramente à seleção de naves, combustível e confirmação da missão.
7. **Mobile — crítica:** sem nomes nas abas, estoques invisíveis e ações relevantes
   fora do primeiro viewport. Botões desabilitados com pouca explicação.

Riscos de acessibilidade observados: ícones sem texto visual no mobile, estados
explicados só por estilo/opacidade e longas listas sem um foco de decisão. Capturas
não comprovam contraste WCAG completo nem uso com leitor de tela; validar teclado,
labels, foco, mensagens vivas e erros no fluxo implementado.

## O começo e o guia da primeira sessão

Uma conta nova começa **sem nada construído**: nenhuma instalação, nave ou defesa. Tem 100
pessoas, os estoques (ferrita 5.000, voláteis 3.000, liga 13.000, componentes 3.600, iônico
400, fusão 100: `FIRST_STOCKS` em `starz/simulation.py`) e a Engenharia orbital. Liga e componentes
pagam o que a base pronta do começo antigo valia. Depois de uma extinção é igual. Um império que já
existia fica como estava, e uma colônia continua a receber o seu pacote.

- **Todo planeta tem pelo menos uma equipe de construção,** mesmo sem Distrito civil.
- **No planeta natal, o primeiro nível destas oito não custa nada e leva 1/20 do tempo:**
  Campo solar, Extrator, Processador, Poço de voláteis, Refinaria, Distrito civil, Centro de
  Pesquisa e Estaleiro (`LANDED` em `starz/progression.py`). Do nível 2 em diante, e numa
  colônia, o preço e o tempo são os de sempre. Um nível demolido volta a ser grátis, e a
  demolição dele não devolve nada.
- **O primeiro Campo solar, Poço, Extrator e Processador não esperam energia nem gente
  livre** (`LIFELINE`). Sem isso havia um fim: um campo, o segundo Distrito civil cheio e
  menos de 840 de liga. `python scripts/balance/newcomers.py 4000` procura outro com
  jogadores ao acaso.

Meta do guia: uma pessoa constrói a base e aprende a jogar sem ajuda. Para um império novo,
ele abre sozinho uma vez em cada navegador, enquanto dura a proteção de novato e o guia não
terminou. Nesse tempo o botão "Ajuda" diz `Guia 2/7` em toda tela e todo tamanho, e o
manual geral fica escondido. Depois da proteção, um guia não terminado não abre mais,
e o botão volta a ser "Ajuda".

| # | Etapa | Está feita quando o servidor recebeu |
|---|---|---|
| 1 | Ligue a energia | a obra do Campo solar |
| 2 | Construa a Horizon | a obra do Estaleiro e `ship`: a montagem de uma Horizon |
| 3 | Abrigue gente e tire ferrita | as obras do Distrito civil e do Extrator |
| 4 | Explore um sistema vizinho | `mission`: uma exploração está a caminho, ou chegou ao destino |
| 5 | Comece a pesquisar | a obra do Centro de Pesquisa e uma pesquisa |
| 6 | Faça liga | a obra do Processador |
| 7 | Receba a nave de volta | `return`: uma nave que explorou chegou em casa |

A nave vem primeiro porque duas coisas demoram: a montagem da Horizon (17,5 min) e o segundo nível
do Campo solar (14,7 min). Um campo dá 8 de energia, o que basta para o Estaleiro (6) e o Distrito
civil (2). Depois disso o Extrator pede o segundo campo, e as duas esperas passam juntas. O Centro de
Pesquisa (3) não cabe ao lado do Estaleiro antes do segundo campo; por isso resta uma espera longa,
em que só há habitantes a acolher.

Minuto em que cada etapa abriu a 1×, em 390×844, do cadastro ao fim: 1 em 0,4; 2 em 0,5; 3 em 3,2;
4 em 18,9; 5 em 20,0; 6 e 7 em 21,4; fim em **26,2** (44 na ordem anterior). A maior espera sem nada a
pedir foi de 14,7 min, pelo segundo Campo solar; a da Horizon, que era de 17, ficou em 1,1.

- **Cada etapa diz por que a obra é feita** e leva a ela. O conselho é uma ordem que o servidor aceita
  agora, ou uma espera com o motivo. O que falta a uma ordem vira a próxima pergunta (`advisor` em
  `experience.ts`, com as regras das telas): energia leva ao Campo solar; gente, a acolher habitantes ou
  antes ao Distrito civil; um recurso, à instalação que o produz, ou ao tempo até ele chegar; uma equipe
  ocupada, ao fim da obra dela. Se gente, casa e energia esperam uma pela outra, o guia manda demolir um
  nível. Vale também depois de pular etapas: sem Estaleiro, a etapa 4 manda construí-lo antes da Horizon.
  Visão geral, a ordem "Sem Centro de Pesquisa" de Colônias e o fim do guia perguntam ao mesmo lugar.
- **A prova:** `tests/fixtures/guide-advice.json` tem estados de jogadores ao acaso com as ordens que o
  servidor aceita em cada um (`PYTHONPATH=tests:. python tests/test_start_from_nothing.py write` o refaz).
  `PYTHONPATH=.:tests python tests/guide_probe.py` procura outros: em cada estado, dá ao motor a ordem de
  cada conselho, e depois segue o guia até o fim.
- **O servidor lembra.** O império novo nasce com o registro `state.universe.first_session`, que
  só tem `landed`, a hora do começo. Cada obra da base e cada etapa é escrita uma vez, com a hora, na mesma
  transação da ação. Nada tira uma etapa: nem demolir, nem perder a nave, nem chamar
  outra frota de volta. `GET /api/state` traz a lista do que foi feito em `first_session`.
- **Um registro sem `landed` é de um império que recebeu a base pronta:** as obras contam como
  feitas. Quem estava no meio do guia guarda o que fez e segue na ordem nova, e quem terminou não volta.
- **Exploração chamada de volta antes de chegar não conta.** Por isso `mission` é
  escrita na chegada; na ida, a própria frota marca a etapa.
- **Império sem o registro não tem guia:** `first_session` é nulo. São os impérios
  criados antes dele. Um império fundado após uma extinção nasce com o registro.
- **O navegador guarda só a escolha do jogador,** por ID do império: guia visto, guia
  fechado no fim e etapas puladas. Sem armazenamento, o guia funciona até a
  página fechar.
- **As esperas dizem o que fazer,** com o relógio do servidor. Sem Horizon, a etapa 4
  leva ao Estaleiro. Com combustível para menos que ida e volta, diz quanto falta. Com a nave a caminho, a etapa 7
  diz o que pedir enquanto isso; sem nave enviada, ela diz o mesmo que a etapa 4. Enquanto falta uma instalação da base, a espera não aconselha um segundo
  nível nem o que tiraria a energia dela (`meanwhile` em `experience.ts`).
- **O fim avisa.** Aparece a mensagem "Guia concluído. Veja o que vem depois.", e o
  botão diz "Guia concluído" até o jogador abrir o fim uma vez.
- **O fim diz o que vem depois:** a próxima ordem para o que falta da base (Poço de voláteis e Refinaria) ou para a segunda equipe (Distrito civil 2), Processador, Extrator, Astrofísica colonial, o
  Laboratório de Engenharia Civil (enquanto o império não tem um), a data da proteção, colônias, alianças, guerras e a Stargrave.

Ao lado de "Faltam N" aparece o tempo até ter o recurso. `timeToPay` refaz a conta de
`produce` em `starz/economy.py` e conta as obras do
planeta que terminam antes. Sem produção, com o armazém pequeno demais ou com a matéria-prima no
fim, o texto diz isso no lugar do tempo. Quando a conta não é segura (por exemplo, uma
frota que pode trazer carga ou uma pesquisa que muda a produção), não aparece tempo.
Os casos de `tests/fixtures/production-forecast.json` vêm do motor e prendem as duas
contas uma à outra.

Teste com um servidor real e descartável, só com toques e cliques, que escreve a hora de cada etapa e as esperas (cerca de 27 min a 1×, 3 min em `STARZ_SPEED=60`):
`node tests/visual-qa/first-session.cjs ORIGEM 390x844 PASTA` (com `ship` no fim, pula a etapa 2). Cada etapa em nove
tamanhos, com dados preparados e depois de `npm run build`:
`node tests/visual-qa/guide.cjs PASTA`.

## Depois do guia

- **Uma pesquisa pede um prédio pelo nome:** "Construa o Laboratório de Engenharia Civil,
  em Instalações.". O nome vem do catálogo (`research_quote` em `starz/progression.py`).
  Se o planeta ainda não tem o prédio que esse laboratório exige, ele vem antes.
- **Instalações mostra o nome inteiro de cada prédio** em todo tamanho. Em telas baixas e em
  celulares, o nome fica no lugar da imagem. "Construir" é o nível 1, "Ampliar" os outros.
- **Uma atualização de fundo não apaga botão de ordem.** Em Instalações e em Pesquisa,
  o botão descansa do clique até a primeira resposta que conta a ordem (`useSingleOrder`).
  Em Instalações, o preço, o nível e as obras vêm da mesma resposta, `GET /api/state`.
  As ordens de Defesas e o acolhimento de habitantes descansam do mesmo modo. Também descansam
  o retorno de uma frota em Frotas, a montagem de uma nave no Estaleiro e, em Engenharia estelar,
  a reserva da estrela, a fase e o cancelamento de um projeto, o módulo, a custódia, a operação de
  uma unidade e o cancelamento de um bombardeio. Em Engenharia estelar o botão espera também a
  resposta sobre os projetos; na aba Custódia, essa e a da custódia; na aba Unidades, só a da
  custódia ou, enquanto ela falta, a dos projetos.
  No Estaleiro e em Engenharia estelar uma recusa do servidor libera o botão na hora; nas outras
  telas, após 0,7 segundo.
  Nesse 0,7 segundo, Engenharia estelar não aceita outra ordem de projeto, módulo ou custódia, nem
  o "Confirmar" que aparece após "Cancelar bombardeio": o segundo clique pode cair em outro botão.
- **As novidades usam o momento da resposta do servidor,** nunca o relógio do navegador.
  Cada nave pronta é avisada uma vez. Uma resposta mais velha que a última, como a guardada
  de outro planeta, não conta. As obras são comparadas planeta por planeta (`changesSince`).
- **O que o próximo nível soma** é o que o servidor dá na velocidade dele (`levelGains`).
  Os casos de `tests/fixtures/next-level.json` vêm do motor.

## Direção implementada

Preservar navy/cyan, tipografia e renderers Imperial Command. O centro de comando
responde “o que tenho / o que está acontecendo / o que faço agora”. Construção,
pesquisa, missões e relações passam a ter destinos próprios. Guia contextual
executa os endpoints atuais, identifica ações no State e permite pular/retomar.
As escolhas do guia e o resumo de retorno ficam no navegador, separados por ID real do
império, e não sincronizam entre dispositivos. As etapas feitas ficam no servidor.

## Fluxo entregue

1. **Entrada e orientação — guiada.** Após autenticar, Central de comando apresenta
   recursos/uso nominal/energia do planeta atual, capacidades, próximos passos e
   atividades. Guia em destaque no início e compacto nas telas de ação.
2. **Recursos e construção — decisão explicada.** Recursos continua com a cadeia
   real do catálogo. Construir separa produção, capacidade e ciência/órbita, mostra
   benefício do próximo nível na velocidade do servidor, custos locais, duração e bloqueios. Não muda a
   validação da engine; o servidor confirma todos os gastos e pré-requisitos.
3. **Pesquisa — seleção + detalhe.** Lista navegável com estados textuais, áreas em
   português, dependências reais clicáveis, níveis exigidos, benefícios, orçamento,
   duração e progresso. Fórmulas avançadas ficam em expansão opcional.
4. **Estaleiro — ação e apresentação juntas.** Modelos disponíveis aparecem primeiro;
   no desktop, catálogo/preview/configuração usam três colunas. Especificações
   secundárias são recolhíveis, custo e tempo usam os dados reais. No mobile a
   configuração vem antes do preview. Nenhuma geometria/asset foi alterada.
5. **Frotas e exploração — sequência completa.** Vazio orienta construir Horizon;
   mapa transfere coordenadas para a tela de missões. Escolher naves → escolher
   objetivo/destino → calcular custo → confirmar. Preview obrigatório, carga e
   combustível insuficientes têm explicação. Códigos de missão viram nomes legíveis.
6. **Retorno e conclusão — feedback por estado.** Resumo compara o último snapshot
   visto com o State atual: obras, pesquisa, naves prontas, chegadas, desbloqueios e
   avisos privados. Variação de estoque é identificada como variação, não atribuída
   artificialmente à produção. Trocar planeta não mistura estoques/obras locais.
7. **Mobile — navegação nomeada.** Recursos reaparecem na Central, navegação mantém
   nomes em texto e rolagem horizontal controlada; listas e inspectors empilham.
   Estados usam texto, foco visível, controles nativos e regiões de status/alerta.

O guia desta entrega foi substituído: veja "O começo e o guia da primeira sessão" acima.

O painel global de operações anterior fica preservado para os modos antigos;
no universo persistente suas atividades passam a compor as telas relevantes,
evita-se duplicação e o espaço é usado pelas decisões do jogador. Diplomacia,
comércio, acolhimento populacional e relatórios anteriores foram mantidos.

## Verificação automatizada e no navegador

- `npm run typecheck`: passou.
- 227 testes Vitest passaram em execução serial (`npx vitest run --maxWorkers=1`).
  Uma execução concorrente com o browser/Docker atingiu o timeout de 5 segundos
  de um teste CPU-intensivo antigo do Space Scene; não foram alterados geradores
  nem o timeout para contornar isso. A execução serial passou sem esse problema.
- Testes Node de planeta, registry, arquivos de assets e ícones passaram.
- Últimas alterações de Estaleiro/guia: 22 testes focados passaram.
- Build dentro do Docker e healthchecks passaram. O `frontend/dist` do host,
  servido pelo aplicativo antigo, não foi sobrescrito.
- Backend, regras, conteúdo YAML, migrações e configuração de banco inalterados.

E2E reproduzível em `scripts/ux_first_session.cjs` (requer Playwright/Chromium
instalados como ferramentas de teste; nenhuma dependência de runtime adicionada):

```bash
docker compose -f compose.persistent.yaml up -d --build --wait
PLAYWRIGHT_MODULE=/caminho/node_modules/playwright \
CHROMIUM_PATH=/caminho/do/chromium \
node scripts/ux_first_session.cjs
```

O teste cria uma conta nova no ambiente isolado `localhost:8030`, registra requests
reais e percorre recursos → construir extrator → pesquisar energia → sair durante
pesquisa → retornar → montar Horizon → escolher sistema no mapa → revisar e enviar
exploração. Confere os resultados no State da API, sem modificar relógio/banco nem
injetar recursos. Também verifica reload do guia, pesquisa bloqueada, insuficiência
real após uma ampliação de campo solar, nomes visíveis na navegação mobile e ausência
de overflow horizontal. Não precisa esperar a missão de exploração inteira terminar.

Capturas atuais e evidência JSON: `tmp/ux-review/after/`. Relatório do E2E em
`e2e.json`; antes em `tmp/ux-review/before/`. São arquivos locais não versionados.
Contas `ux_audit_*`/`ux_play_*` são somente atores novos de QA no banco experimental;
nenhuma partida anterior foi apagada ou reinicializada.

## Limites da revisão

Foco na primeira sessão: desktop 1440×900 e mobile 390×844 em Chromium/SwiftShader.
Não é benchmark de GPU, certificação WCAG, auditoria de segurança ou estudo com
novos jogadores humanos. Diplomacia, comércio, combate e colonização conservaram
seus sistemas; não tiveram um novo teste end-to-end nesta revisão de UX.
A validação humana de clareza e direção visual continua necessária.
