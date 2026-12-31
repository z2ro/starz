# Partida acelerada até a Stargrave

Três contas jogadas por um programa, só pela API pública, em 31/12/2026, no código de `717baef`. Nenhuma regra ou número mudou.

> Depois desta partida, em 31/12/2026, seis regras mudaram: a proteção e a energia da Stargrave seguem `STARZ_SPEED`, a Wayfarer leva 6.300, a expedição rende 35 vezes mais, o Poço de voláteis não pede trabalhadores livres, e mísseis e Escudos têm outros números ([balance.md](balance.md) 4.4 e 4.7). O texto abaixo é o registro da partida e não foi refeito. A partida com as regras novas e com guerra está em [match-with-a-war.md](match-with-a-war.md).

```bash
scripts/playtest/run.sh                  # a partida a 1500×, de um banco vazio até a Stargrave (58 min)
scripts/playtest/run.sh speeds 500 1500  # duas velocidades ao mesmo tempo, até o tier III e a primeira colônia (17 min)
```

Contas: **direta** (o caminho mais curto para a Stargrave), **frotas** (mapas, colônias, comércio), **casual** (ordens a cada 6 h do ritmo projetado). Os tempos são dias do ritmo projetado desde a criação da conta.

## Resultado

A Stargrave foi montada e se moveu. **Ela não lutou:** nenhuma guerra pode ser declarada nos primeiros 7 dias reais de um universo, porque todos os impérios estão sob proteção de iniciante, e `STARZ_SPEED` não encurta esse prazo. O ataque entre contas parou no mesmo ponto. A força da Stargrave em batalha, que muda em outro trabalho, não foi medida aqui.

| Pedido | Resposta |
|---|---|
| `POST /api/universe/diplomacy`, `intent: war`, contra `frotas` e `casual` | 400: *frotas* (ou *casual*) *está sob proteção de iniciante e não pode receber declaração de guerra.* Faltavam 6,96 dias reais. |
| `POST /api/universe/stargrave`, `action: attack` | 400: *Operação hostil exige guerra ativa.* |
| `POST /api/universe/mission`, `ATTACK` | 400: *Ataque exige guerra declarada contra o proprietário.* |

## Marcos a 1500×

| Marco (dia) | direta | frotas | casual | `simulate.py` |
|---|---|---|---|---|
| Primeira nave / levantamento | 4,21 / 4,48 | 0,05 / 0,44 | 1,06 / 1,34 | — |
| Tier II | 0,96 | 5,55 | 2,34 | 1,08 |
| Tier III | 4,67 | 7,62 | 5,44 | 5,21 |
| Colônias 1 / 2 fundadas | — | 7,20 / 14,33 | — | — |
| Tier IV | 26,46 | 21,61 | 14,18 | 16,69 |
| Tier V | 29,24 | 30,77 | 23,02 | 29,94 |
| Ciência da Stargrave | 31,05 | — | — | 35,05 |

A direta pesquisa o que a próxima fase pede, por isso deixa o tier IV militar para depois. A casual não gasta com módulos nem colônias.

| Stargrave (direta) | Dia |
|---|---|
| Estrela reservada | 21,67 |
| Módulos vistos prontos: contenção, escudos, controle, propulsão, armas | 23,43; 24,10; 26,01; 26,18; 29,68 |
| Fases 1 a 5, início → fim | 24,29 → 27,29; 27,44 → 30,44; 30,52 → 33,52; 33,61 → 36,62; 36,83 → 39,83 |
| Stargrave existe | 39,85 |
| Parte / chega ao planeta natal, 1 sistema | 59,98 / 60,17 |

Os 20 dias parados são efeito da velocidade: a energia nasce em zero e sobe 1 por segundo **real**. Sair pede 1.100 (piso de 1.000 + 100 por sistema), ou 18 min reais; a 1× isso é 0,01 dia.

| O que segurava a próxima ordem (horas do ritmo) | direta | frotas | casual |
|---|---|---|---|
| Dando ordens, sem a leitura do planeta natal que abre cada visita (ela conta nas outras linhas) | 558 (39%) | 770 (53%) | 328 (23%) |
| Nada a pedir: pesquisas e obras em curso | 372 (26%) | 408 (28%) | 793 (55%) |
| Esperou Liga refinada | 516 (36%) | 259 (18%) | 321 (22%) |
| Esperou Voláteis | 0 | 12 (1%) | 4 (0%) |

## Velocidade

| Marco (dia) | 500× | 1500× | Diferença |
|---|---|---|---|
| direta: Tier II / III | 0,69 / 4,44 | 0,82 / 4,64 | +19% / +4% |
| casual: Tier II / III | 3,01 / 4,76 | 3,28 / 5,54 | +9% / +16% |
| frotas: Tier II / III | 4,21 / 5,30 | 5,13 / 7,05 | +22% / +33% |
| frotas: colônia fundada / com processador | 4,73 / 5,55 | 6,68 / 13,13 | +41% / +136% |
| Atraso para ver o fim de uma ordem, mediana em min: direta / frotas | 8 / 8 | 38 / 309 | |

A 1500× a partida cabe em uma hora e serve para a direta. Para frotas e colônias, usar os tempos de 500×. A resposta mediana foi de 0,9 a 1,3 s a 500× e de 1,8 a 2,5 s a 1500×; na partida de 1500×, a direta via o fim de uma ordem 45 min do ritmo depois.

Nesta partida não encurtavam com `STARZ_SPEED`: proteção (7 dias reais), extinção, custódia estelar, preparação de bombardeio e a energia da Stargrave. A proteção e a energia encurtam desde `db84cce`; a preparação, desde `3544e27`.

## Medidas

- **Colônia:** com 24 de Liga e sem extrator nem processador, nada se constrói e o estoque não muda em 35 dias. Extrator, poço, segundo campo solar e processador custam 3.528 de Liga + Componentes; 3.496 vieram do planeta natal, em 14 viagens de Wayfarer e 640 de combustível iônico. A 500×: extrator 11 h depois da fundação, processador 20 h depois.
- **Combustível iônico:** levantar os 48 sistemas do raio 3 custa 2.648; o estoque inicial é 400 e a refinaria nível 1 faz 1.440 por dia. A 500×, a conta de frotas ficou 11,9 h parada por isso até o dia 1,64, quando terminou o mapa; depois, nenhuma conta parou. Quem resolveu foi a refinaria. O comércio seria mais barato (300 de Liga, 50 min de um processador nível 1, por 180 de iônico, 3 h de refinaria), mas a oferta do dia 1,17 só foi aceita no 4,46: aceitar exige Logística 1.
- **Expedição:** 40 de fusão (100 min de refinaria nível 1) por 28 de minério e 14 de voláteis (menos de 3 min de um extrator e de um poço). Não paga o combustível nem a Odyssey (3.850 + 2.450).
- **Saque:** não jogado, por causa da proteção. Ver a medição em [balance.md](balance.md) 4.7.
- **Travamento:** sem voláteis e sem trabalhadores livres, não dá para acolher habitantes nem abrir um poço. Aconteceu 5 vezes com frotas e 1 com casual; a saída foi demolir um processador.
- **Integridade:** nenhum erro 500 em 2.501 requisições e nenhum ganho acima da produção nem perda acima do consumo sem explicação, com tolerância de 1 unidade + 0,2%.

## Limites

O programa não é um bom jogador: suas colônias não têm laboratórios, e ele só amplia voláteis quando faltam. As duas execuções rodaram juntas por 16 min, com outros trabalhos na mesma máquina. Os marcos variam entre execuções na mesma velocidade: o tier III de frotas a 1500× veio no dia 7,62 na partida e no 7,05 na comparação das velocidades.
