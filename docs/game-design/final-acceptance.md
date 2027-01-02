# Aceitação final: do cadastro à Stargrave

O jogo terminado, jogado em sete partes em 1 e 2 de janeiro de 2027 (UTC). Seis partes usaram o commit `57107b8`, cuja árvore é a de `main` em `7966dc8`; a atualização usou `bfd8609`. Continua os registros de [accelerated-match.md](accelerated-match.md) e [match-with-a-war.md](match-with-a-war.md).

**Objetivo:** várias contas, do cadastro à Stargrave, sem beco sem saída nem defeito que pare um jogador.

**Resultado:** nas sete partes não apareceu defeito do jogo que pare um jogador. Nenhuma conta fez à mão o caminho inteiro: o desenvolvimento entre a primeira sessão e a Stargrave foi preparado no banco, e só os programas o jogaram. A peça que falta em cada parte está em "O que não foi verificado".

"À mão" quer dizer pela tela: um roteiro clicou, tocou e digitou no Chromium, e quem testou leu os textos e parte das imagens. Não houve jogadores humanos.

## As sete partes

| Parte | À mão | Com ajuda | Resultado |
|---|---|---|---|
| 1. Conta e primeira sessão (600×, 1440×900 e 390×844) | Cadastro, entrada, recuperação por código, senha trocada pelo administrador, planeta vazio, o guia até o fim nas duas contas | Nada além da velocidade | Funciona. A primeira colônia não foi fundada: faltaram pesquisa e Liga quando o tempo acabou |
| 2. Economia, mercado e bens (60×, 1366×768 e 390×844) | Acolher 100 habitantes, ampliar o Distrito civil, uma troca entre as duas contas, três remessas à colônia, duas com módulo | Impérios, colônia, estoques cheios e falta de energia postos no banco; prazo de dois módulos adiantado | Funciona, jogada em parte: pesquisa, obra no celular e cancelar oferta ficaram para a parte 5 |
| 3. Aliança, guerra e extinção (600×, três contas) | Aliança, declaração de guerra, espionagem, mísseis, ataque, saque, paz, novo começo | Impérios prontos; a conta inimiga 20 min mais velha, para acabar a proteção; último acesso recuado 366 dias, para a extinção | Funciona. 6 de 15 mísseis interceptados; saque de 34.020, igual à capacidade anunciada |
| 4. Stargrave (1440×900 e 390×844) | Reserva da estrela, módulo Contenção e sua entrega, início das fases 1 e 5, ataque orbital, um bombardeio cancelado e um concluído, espionagem, conserto, ataques até a perda da unidade | Impérios com toda a pesquisa e cerca de 20 milhões de cada estoque; módulos 2 a 5, fases 2 a 4 e um ataque pelo motor; defesas do alvo retiradas; relógio adiantado em cada espera; sensores e contrainteligência zerados; combustível da frota aumentado; dez Horizon novas pelo motor | Funciona até a destruição e o núcleo em órbita. O tiro com mira não foi jogado |
| 5. Economia, mercado e colônia, de novo (60×, 1366×768 e 390×844) | Ordens de pesquisa e de obra nos dois tamanhos (a pesquisa não foi seguida até o fim), troca aceita, oferta cancelada, colônia fundada pelo mapa, exploração completa no celular | Impérios prontos; Campo solar do nível 14 ao 2 e de volta | Funciona no que foi jogado. O envio de bens à colônia nova não saiu, e não se sabe se a causa é o jogo ou o roteiro; na parte 2, três remessas a uma colônia chegaram |
| 6. Partida por programas (4500×, 6500×, 9000×) | Nada: só a API | Limites de CPU aumentados; um segundo programa terminou a luta | A Stargrave foi destruída a 9000×, mas nenhuma execução foi do começo ao fim |
| 7. Atualização e README (`bfd8609`) | Cadastro no navegador; contas antigas entram e abrem frotas, pesquisa e diário | Impérios 10 dias mais velhos, prazos adiantados e velocidade de 5 para 600 | 26 tabelas e 295 linhas, 0 diferenças na atualização a partir de `0b29c9f` e de `bcb02b2`; as ordens em andamento terminaram |

Na parte 4, o primeiro ataque levou o casco de 160.000 a 76.394. O conserto custou 222.036 de Liga e 139.566 de Componentes e levou 1 d 12 h 33 min do jogo. O bombardeio levou o Laboratório de Engenharia Civil do nível 7 ao 0.

Os registros do servidor das partes 1 a 6 não têm erro 500. Nas partes 3, 4 e 5, o começo dos registros do navegador se perdeu.

## A partida por programas

| | 4500× | 6500× | 9000× | 1500×, [registro anterior](match-with-a-war.md) |
|---|---|---|---|---|
| Minutos reais / dia alcançado | 12,0 / 37,6 | 10,0 / 45,3 | 8,4 / 52,4 | 39 / cerca de 40 |
| Tier III, direta (dia) | 5,47 | 7,03 | 9,83 | 4,49 |
| Tier V, direta (dia) | 30,31 | 32,28 | não lido | 28,06 |
| Stargrave existe (dia) | não; fase 4 desde o 33,76 | 43,08 | cerca de 50 | 37,57 |
| Onde o roteiro parou | fase 4 | bombardeio em preparação | bombardeio em preparação | paz |

- **O servidor se atrasa nestas velocidades.** A resposta mediana foi de cerca de 0,4 s no começo e de 0,5 a 0,75 s depois, com p90 de até cerca de 1,5 s. A 6500×, direta viu uma ordem terminar 58 min do jogo depois do prazo (mediana), contra 6 a 1500×. Os dias desta tabela não medem o ritmo do jogo.
- **Os roteiros acabaram antes da luta.** A 4500×, 12 min são só 37,5 dias, e a partida precisa de cerca de 41. Os códigos de saída não foram guardados.
- **Outro programa terminou a luta a 9000×.** A Stargrave atacou guarda: 6 rodadas sem vencedor, casco de 160.000 a 152.192 e escudo de 39.919 a 0. guarda a incapacitou na 2ª batalha e a destruiu na 8ª, com 75 naves e perda de 68.880. Entre a 5ª e a 6ª houve uma paz e outra declaração de guerra, e guarda teve mais tempo real para se refazer.
- **A 6500× ela não foi destruída.** Sem espionagem antes, a mira foi recusada; guarda perdeu cerca de 540.000 em quatro batalhas, e a unidade ficou incapacitada.
- **Integridade, nas três execuções:** 0 erros 500, 0 tracebacks, 0 números que não fecham e nenhum estoque negativo nas consultas ao banco.

**Uma partida sem interrupção até a paz** foi feita pela última vez a 1500×, num commit mais antigo, `f5bc474` ([match-with-a-war.md](match-with-a-war.md)). Não foi repetida no código final.

## O que foi encontrado

"Corrigido" quer dizer que o código deste registro já tem a mudança.

| Parte | Achado | Estado |
|---|---|---|
| 7 | `scripts/persistent_smoke.py` falhava numa conta nova, que começa sem instalações | corrigido |
| 1 | O aviso "Guia concluído" cobria a barra do alto a 1440×900 e impedia o clique em Guia | corrigido; de 321 a 324 px de largura resta uma pequena sobreposição |
| 1 | "Astrofísica insuficiente", ao fundar colônia, não levava à pesquisa | corrigido |
| 1 e 5 | "Calcular missão" continuava ligado para uma colônia impossível, e o servidor respondia 400 | corrigido |
| 1 | Uma etapa pulada do guia continuava "(pulada)" depois de feita | corrigido |
| 1 e 5 | "Energia" na barra do alto mostrava a geração e escondia a falta: 35,7 com margem de −179 | corrigido |
| 2 | Digitar as coordenadas da própria colônia não a escolhia, e a remessa com módulo era recusada | corrigido; com mais de um planeta seu no lugar, a recusa pede a escolha na lista |
| 2 | Uma recusa antiga continuava na tela depois de a ordem ser aceita | corrigido |
| 3 | O inimigo em guerra não era avisado da extinção; só os aliados eram | corrigido |
| 3 | O alvo de uma espionagem lia "Reconhecimento de … detectado" | corrigido |
| 3 | O relatório de batalha dá ao atacante a munição exata que resta ao defensor | fica como está |
| 3 | "Novidades do império" podia mostrar os avisos na ordem inversa | corrigido; uma pesquisa ou instalação cujo aviso já saiu dos cinco últimos entra com a hora do mais antigo deles |
| 3 | "1 UNIDADES" e "lançamento de 1 mísseis" | corrigido |
| 4 | A mira escolhida sumia sem aviso quando a página era recarregada | corrigido |
| 4 | A opção vazia de Subsistema dizia "sem pesquisa de mira" também a quem tem a pesquisa | corrigido |
| 6 | Pedir uma nave que já não está na frota responde "Nave não pertence ao jogador." | fica como está |

## O que não foi verificado

- **Correções:** foram feitas depois do jogo. As sete partes não foram jogadas de novo no código corrigido; cada correção foi testada separadamente.
- **Caminho inteiro:** uma só conta, à mão, do cadastro à Stargrave; uma partida sem interrupção até a paz no código final; a paz depois da destruição.
- **Stargrave:** o resultado de um ataque com mira pela tela; cancelar o conserto, ou uma batalha que o interrompa; a custódia do núcleo depois de 24 h; o resultado do bombardeio na partida por programas.
- **Guerra:** mísseis ou frotas em voo quando chega a paz ou a extinção; recusar a paz; romper uma aliança; consertar defesas; extinção com colônias, trocas ou Stargrave; ordens de guerra no celular, fora as da parte 4.
- **Economia:** as telas da colônia fundada na parte 5 e o envio de bens a ela; falta de energia na tela do celular na parte 5; tempos reais de viagem, porque a 60× uma viagem levou 2 s.
- **Telas:** a maior parte das imagens não foi olhada uma a uma; 320×568 só em Visão geral; na parte 3, as telas foram abertas pelo endereço, não pelo menu; nenhum aparelho físico e nenhum navegador além do Chromium.
- **Atualização:** bancos antigos com uma Stargrave, entregas de módulo ou uma ordem que falhou. Da suíte Python, cerca de 215 de 654 testes passaram nesta parte antes de ela ser parada por tempo. O passo `git clone` do README não foi confirmado, e `npm test` e `ruff` não foram executados nesta parte.
- **Defesas pelo navegador:** `scripts/defense_qa.cjs` não roda nas telas de hoje ([planetary-defense.md](../planetary-defense.md)).
