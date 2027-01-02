# Partida com guerra, até a luta da Stargrave

Quatro contas jogadas por um programa, só pela API pública, em 01/01/2027. O servidor é o de `f5bc474`. Continua o registro de [accelerated-match.md](accelerated-match.md). O registro seguinte é a [aceitação final](final-acceptance.md).

```bash
scripts/playtest/run.sh   # a 1500×, de um banco vazio até a paz depois da luta (39 min); sai com 0 só se a Stargrave atacou e foi atacada
python scripts/balance/fortress.py --check   # a frota da partida contra a Stargrave, no simulador
```

Contas: **direta** (o caminho mais curto para a Stargrave), **frotas** (mapas, uma colônia, saques), **casual** (ordens a cada 6 h do ritmo projetado; só arma defesas depois do primeiro ataque, e desiste delas depois de ler o ataque de uma Stargrave) e **guarda** (defesas desde o começo e uma frota contra a Stargrave). Os tempos são dias do ritmo projetado. Perdas e saques são unidades de recurso; as perdas somam Liga, Componentes e Voláteis, e 1 Dominion custa 35.700.

## Resultado

A guerra foi jogada até o fim. A Stargrave venceu casual, bombardeou o planeta (10 níveis perdidos) e atacou guarda, onde perdeu o escudo. A frota de guarda, de 15,2 Dominion em naves menores, a incapacitou em 2 batalhas e a destruiu em 8, com perda de 68.880 (1,9 Dominion). A Stargrave custou 1.425.000 em módulos e durou do dia 37,57 ao 39,92.

## Marcos

| Marco (dia) | direta | frotas | casual | guarda |
|---|---|---|---|---|
| Primeira nave | 4,27 | 0,09 | 1,07 | — |
| Primeira defesa | — | 0,28 | 7,58 | 0,16 |
| Tier II | 0,71 | 4,33 | 2,53 | 5,60 |
| Tier III | 4,49 | 5,18 | 5,03 | 6,31 |
| Colônia 1 fundada | — | 4,73 | — | — |
| Primeira expedição | — | 11,26 | — | — |
| Tier IV | 26,18 | 13,09 | 13,28 | — |
| Tier V | 28,06 | 22,31 | 21,78 | — |
| Estrela reservada | 20,74 | — | — | — |
| Ciência da Stargrave | 29,75 | — | — | — |
| Fases 1 a 5, fim de cada uma | 25,48; 28,50; 31,52; 34,53; 37,55 | — | — | — |
| Stargrave existe / chega ao planeta natal | 37,57 / 37,64 | — | — | — |

O programa não marca a primeira nave de guarda.

## A guerra, passo a passo

| Dia | Pedido | Resposta e resultado | Perde quem ataca / defende |
|---|---|---|---|
| 4,86 | frotas declara guerra a casual | 400: *casual está sob proteção de iniciante e não pode receber declaração de guerra.* | — |
| 7,27 | A mesma declaração, e outra a guarda | 200, em guerra | — |
| 7,45 | Saque **sem guarda**: 2 Vanguard + 5 Wayfarer | Vence; traz 44.100, o porão cheio | 0 / 840 |
| 7,69 | 2 Vanguard contra guarda | Perde a frota | 5.740 / 0 |
| 7,80 | guarda responde: 6 Vanguard + 1 Wayfarer | Vence; traz 6.300 | 0 / 14.840 |
| 8,43 | 2 Vanguard contra casual, já com 6 defesas pontuais | Perde a frota | 5.740 / 840 |
| 8,55 | casual repara a defesa que ficou com 2% do casco | Pronta em 25 min do ritmo | — |
| 9,33 | Saque **com guarda**: 8 Vanguard + 5 Wayfarer | Vence; traz 44.100 | 2.870 / 5.880 |
| 9,76 | 10 mísseis em casual, que refez as 6 defesas | 0 interceptados; as 6 defesas caem | 22.750 / 5.040 |
| 9,77 | 10 mísseis em guarda, com 2 sistemas de interceptação | 10 interceptados | 22.750 / 0 |
| 9,79 | frotas propõe a paz às duas | casual aceita no 10,07; guarda, no 10,23 | — |
| 37,64 | direta declara guerra a guarda e a casual | 200, em guerra | — |
| 37,75 e 37,82 | Stargrave ataca casual, 2 vezes: 6 defesas e 1 Horizon | Sem vencedor, depois vence | 0 / 5.880 |
| 37,86 | Bombardeio de casual | 400: *Sem superioridade orbital.* Logo depois da vitória, casual pediu 5 defesas pontuais e 1 Horizon, prontas na batalha seguinte | — |
| 37,89 | Stargrave ataca casual de novo | Vence as 5 defesas e a Horizon | 0 / 5.040 |
| 37,92 | Bombardeio de casual | 200, pronto em 44 s reais; mover a unidade responde 400: *Unidade indisponível ou com operação ativa.* | — |
| 38,70 | O bombardeio acontece | 0 absorvido; caem 7 laboratórios civis, 2 fundamentais e a refinaria | 0 / 10 níveis |
| 38,74 | Stargrave ataca o planeta de guarda: 77 naves e 12 defesas | 6 rodadas, sem vencedor; casco 160.000 → 152.159, escudo 39.853 → 0 | 0 / 6.510 |
| 38,79 | guarda espiona a Stargrave | O relatório a mostra, e a mira é aceita | — |
| 39,00 | guarda ataca com 75 naves, mira nas armas | Armas destruídas; casco 140.203 | 68.880 / 0 |
| 39,17 | 54 naves, mira na contenção | Incapacitada; casco 128.565 | 0 / 0 |
| 39,29 a 39,92 | 6 ataques com 60 a 73 naves, sem mira | Destruída na 8ª batalha | 0 / 0 |
| 39,99 | direta propõe a paz às duas | guarda aceita no mesmo dia; casual, no 40,29 | — |

Os dias das batalhas são os de direta; os dos pedidos, os da conta que pediu. A diferença é de poucos centésimos.

## A luta no simulador

guarda usou 46 Vanguard, 15 Aegis e 14 Leviathan, com Armas, Blindagem e Escudos 5, Doutrina naval 3 e Guerra de contenção, e repôs Vanguard entre as batalhas. Jogadas de novo no simulador, com as mesmas forças e a mesma mira, as 12 batalhas da Stargrave dão as mesmas perdas e os mesmos vencedores. O casco fica até 186 pontos diferente nas batalhas de guarda e é igual nas quatro da Stargrave. As 24 naves perdidas caíram na primeira batalha: com as armas destruídas, a Stargrave não causa mais perdas.

| A frota da partida, sem reposição (`--check`) | Batalhas até destruir | Incapacita na | Perda da frota |
|---|---|---|---|
| Stargrave da partida: casco 152.159, sem escudo, com mira | 8 | 2ª | 68.880 |
| Inteira, com as tecnologias, com mira | 12 | 3ª | 219.520 |
| Inteira, com as tecnologias, sem mira | não destrói | — | 542.570, a frota toda |
| Inteira, sem tecnologia, com mira | não destrói | — | 542.570, a frota toda |
| Inteira, sem tecnologia, sem mira | não destrói | — | 542.570, a frota toda |

A frota mais barata que a para está em [balance.md](balance.md) 4.9.

## Expedição e colônia

- **Expedição:** uma Odyssey com uma Wayfarer gastou 56 de fusão e trouxe 2.311 de minério e 1.155,5 de voláteis.
- **Colônia:** 3.496 de Liga + Componentes foram em 1 viagem e 48 de iônico. Fundada no dia 4,73, com mina no 5,12 e processador no 5,46.

## Medido fora desta partida

- **Bombardeio contra escudo planetário**, em 31/12/2026, numa cópia do banco de uma partida anterior: com 3 geradores, Escudos 5 e 11 defesas pontuais, logo que as armas caíram, 2.000 de 2.000 absorvidos e nenhum nível perdido. Com os geradores já destruídos, 10 níveis perdidos.
- **Mísseis**, numa partida anterior, sem registro aqui: 10 mísseis num planeta sem estruturas não fazem dano e custam 22.750.

## Limites

- **Integridade:** nenhum erro 500 em 6.985 requisições, nenhum aviso repetido e nenhum estoque fora do esperado, com tolerância de 1 unidade + 0,2%.
- A partida não mostra um bombardeio contra escudo, o ataque de várias contas à Stargrave, nem escoltas com ela.
- O programa não é um bom jogador. guarda se preparou para esta luta, e direta bombardeia antes de atacar guarda para que a preparação chegue ao fim. Outros trabalhos rodavam na mesma máquina.
