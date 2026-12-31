# Partida com guerra, até a luta da Stargrave

Quatro contas jogadas por um programa, só pela API pública, em 31/12/2026, no código de `51c1d12`. O servidor é o de `02edcc8`: nenhuma regra ou número mudou. Continua o registro de [accelerated-match.md](accelerated-match.md), já com as seis regras novas.

```bash
scripts/playtest/run.sh   # a 1500×, de um banco vazio até a paz depois da luta (39 min); sai com 0 só se a Stargrave atacou e foi atacada
```

> **Nota de 31/12/2026, depois da partida:** o tiro da Stargrave agora segue de nave em nave ([balanceamento 4.9](balance.md)). Este registro fica como foi jogado, com um alvo por tiro. `python scripts/balance/fortress.py --check` repete os números da luta com a regra daquele dia.

Contas: **direta** (o caminho mais curto para a Stargrave), **frotas** (mapas, uma colônia, saques), **casual** (ordens a cada 6 h do ritmo projetado; só arma defesas depois do primeiro ataque) e **guarda** (defesas desde o começo e uma frota contra a Stargrave). Os tempos são dias do ritmo projetado. Perdas e saques são unidades de recurso; as perdas somam Liga, Componentes e Voláteis, e 1 Dominion custa 35.700.

## Resultado

A guerra foi jogada até o fim. A Stargrave atacou dois planetas e perdeu os 40.000 de escudo na primeira batalha. A frota de guarda, de 15,2 Dominion em naves menores, a incapacitou em 2 batalhas e a destruiu em 7, com perda de 8.610. A Stargrave custou 1.425.000 em módulos e durou 1,9 dia. O bombardeio foi aceito, mas não chegou a acontecer.

## Marcos

| Marco (dia) | direta | antes | frotas | antes | casual | antes | guarda |
|---|---|---|---|---|---|---|---|
| Primeira nave | 3,97 | 4,21 | 0,11 | 0,05 | 1,07 | 1,06 | 6,51 |
| Tier II | 0,71 | 0,96 | 4,80 | 5,55 | 3,03 | 2,34 | 5,51 |
| Tier III | 4,54 | 4,67 | 5,66 | 7,62 | 5,05 | 5,44 | 6,21 |
| Colônia 1 fundada | — | — | 5,11 | 7,20 | — | — | — |
| Tier IV | 26,50 | 26,46 | 14,19 | 21,61 | 13,04 | 14,18 | — |
| Tier V | 28,40 | 29,24 | 22,65 | 30,77 | 21,53 | 23,02 | — |
| Ciência da Stargrave | 30,11 | 31,05 | — | — | — | — | — |
| Fases 1 a 5, início → fim | 22,80 → 37,91 | 24,29 → 39,83 | — | — | — | — | — |
| Stargrave existe / chega ao planeta natal | 37,93 / 37,96 | 39,85 / 60,17 | — | — | — | — | — |

"Antes" é a partida antiga, a 1500×. A espera de 20 dias pela energia acabou. O programa também mudou, então as outras diferenças não medem só as regras.

## A guerra, passo a passo

| Dia | Pedido | Resposta e resultado | Perde quem ataca / defende |
|---|---|---|---|
| 6,58 | frotas declara guerra a casual | 400: *casual está sob proteção de iniciante e não pode receber declaração de guerra.* | — |
| 7,67 | A mesma declaração, e outra a guarda | 200, em guerra | — |
| 7,74 | Reconhecimento de casual | Detectado; vê de 0 a 2 naves e nenhuma defesa | — |
| 7,99 | Saque **sem guarda**: 2 Vanguard + 5 Wayfarer | Vence; traz 44.100, o porão cheio | 0 / 840 |
| 8,42 | 2 Vanguard contra guarda | Perde a frota | 5.740 / 0 |
| 8,44 | guarda responde: 8 Vanguard + 1 Wayfarer | Vence; traz 6.300 e volta inteira | 0 / 12.810 |
| 9,70 | 2 Vanguard contra casual, já com 6 defesas pontuais | Perde a frota | 5.740 / 840 |
| 9,82 | casual repara a defesa que ficou com 2% do casco | Pronta em 25 min do ritmo | — |
| 10,83 | Saque **com guarda**: 8 Vanguard + 5 Wayfarer | Vence; traz 44.100 | 2.870 / 5.040 |
| 11,29 | 10 mísseis em casual, que refez as 6 defesas | 0 interceptados; as 6 defesas caem | 22.750 / 5.040 |
| 11,30 | 10 mísseis em guarda, com 2 interceptadores | 10 interceptados | 22.750 / 0 |
| 11,41 | frotas propõe a paz às duas | casual aceita no 11,80; guarda, no 11,84 | — |
| 37,96 | direta declara guerra a guarda e a casual | 200, em guerra | — |
| 38,02 | Stargrave ataca o planeta de guarda: 77 naves e 12 defesas | 6 rodadas, sem vencedor; casco 160.000 → 152.233, escudo 40.000 → 0 | 0 / 6.510 |
| 38,10 e 38,18 | Stargrave ataca casual, 2 vezes | Sem vencedor, depois vence | 0 / 5.880 |
| 38,23 | Bombardeio de casual | 200, pronto em 64.800 s **reais**; mover a unidade responde 400: *Unidade indisponível ou com operação ativa.* | — |
| 38,44 | guarda ataca a Stargrave na órbita antiga | 400: *Alvo estelar indisponível nesta órbita.* Acha-a sobre casual às 38,53 | — |
| 38,63 | guarda ataca com 75 naves, mira nas armas | Armas destruídas; casco 138.836 | 8.610 / 0 |
| 38,78 | 72 naves, mira na contenção | Incapacitada; casco 125.700 | 0 / 0 |
| 38,92 a 39,61 | 5 ataques com 73 naves, no casco | Destruída na 7ª batalha | 0 / 0 |
| 39,84 | direta propõe a paz às duas | guarda aceita no 40,18; casual, no 40,54 | — |

## A Stargrave contra 40 Dominion

guarda usou 46 Vanguard, 15 Aegis e 14 Leviathan, com Armas, Blindagem e Escudos 5, Doutrina naval 3 e Guerra de contenção. A Stargrave já estava sem escudo. O simulador, com essas forças, repete a partida: 7 batalhas e perda de 8.610, com casco até 240 pontos diferente (na partida, 1 nave foi reposta). Os três ataques da Stargrave dão no simulador as mesmas perdas e o mesmo casco.

| A mesma frota contra uma Stargrave inteira (simulador) | Batalhas até destruir | Perda da frota |
|---|---|---|
| Com as tecnologias, com mira | 9 | 22.960 |
| Com as tecnologias, sem mira | 8 | 132.020 |
| Sem tecnologia, com mira | 15 | 40.180 |
| Sem tecnologia, sem mira | não destrói | 542.570, a frota toda |

| Menor frota que destrói ou incapacita em até 20 batalhas (simulador) | Dominion | Perde |
|---|---|---|
| Só Dominion, sem tecnologia | 43 | 37 |
| Só Dominion, Escudos 5 | 30 | 28 |
| Só Dominion, Armas, Blindagem e Escudos 5, Doutrina naval 3 | 23 | 17 |
| O mesmo, com mira | 10 | 6 |
| 56% Vanguard, 40% Aegis e 4% Leviathan, com as mesmas tecnologias e mira | 6 | 2,6 |

Os 40 Dominion valem para uma frota só de Dominion, sem tecnologia e sem mira. A Stargrave dava um tiro por rodada, na nave de menor casco: destruía no máximo 6 naves por batalha, e naves baratas a esgotavam (desde `74deb30`, o tiro segue de nave em nave). Com as armas destruídas, ela não causa mais perdas.

**Bombardeio:** não foi medido na partida, porque a preparação levava 18 h reais (desde `3544e27`, segue `STARZ_SPEED`). Fora dela, numa cópia do banco com o relógio 18 h adiante:

| Planeta | Absorvido | Níveis perdidos |
|---|---|---|
| Sem escudo planetário | 0 | 10 de 88 |
| 3 geradores, Escudos 5, poucas armas | 0: os geradores caíram na batalha anterior | 10 |
| 3 geradores, Escudos 5, 11 defesas pontuais, bombardeio logo que as armas caíram | 2.000 de 2.000 | 0 |

## Expedições, colônia e travamento

- **Expedição paga o combustível.** Uma Odyssey com uma Wayfarer gastou 56 de fusão e trouxe 2.311 de minério e 1.155 de voláteis. A refinaria nível 1 faz 56 de fusão em 140 min, com 420 de voláteis.
- **Colônia:** 3.496 de Liga + Componentes foram em 2 viagens e 96 de iônico (antes, 14 e 640). Numa partida anterior com o mesmo plano bastou 1 viagem. Fundada no dia 5,11, com mina no 5,95 e processador no 6,77.
- **Travamento:** não ocorreu nesta partida. Numa partida anterior, sem registro aqui, direta ficou sem voláteis e sem trabalhadores livres 2 vezes e saiu abrindo um poço. Numa cópia do banco, casual foi levada a esse estado e saiu do mesmo jeito.

## Defeitos e limites

- Nesta partida, declarar guerra, propor paz e aceitá-la não gerava aviso para o outro lado (corrigido depois, em `8f8dd8d`).
- No código desta partida, o bombardeio cancelado porque as armas caíram não gerava relatório para nenhum lado (corrigido depois, em `3cee20f`). A preparação não seguia `STARZ_SPEED` nem podia ser cancelada, e prendia a unidade mesmo depois da paz (corrigido depois, em `3544e27`).
- O saque enchia o porão em ordem alfabética dos recursos: Componentes primeiro; Voláteis por último (desde `780d566`, corta todos na mesma proporção).
- 10 mísseis num planeta sem estruturas não fazem dano e custam 22.750 (visto numa partida anterior, sem registro aqui).
- **Integridade:** nenhum erro 500 em 6.345 requisições, nenhum aviso repetido e nenhum estoque fora do esperado, com tolerância de 1 unidade + 0,2%.
- A partida não mostra o ataque de várias contas à Stargrave, nem escoltas com ela. O programa não é um bom jogador, e guarda se preparou para esta luta. Outros trabalhos rodavam na mesma máquina.
