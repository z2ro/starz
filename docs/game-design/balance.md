# Balanceamento e validação de design

## 1. Propósito e escopo

Separar fórmulas executadas de hipóteses do [GDD §10 e §13](STARZ-GDD-v1.md). Registrar necessidades de simulação, sem alterar valores ou executar uma nova rodada de testes.

## 2. Comportamento implementado

`IMPLEMENTED`: custos, taxas e perfis vêm dos catálogos efetivos. Fórmulas compartilhadas geram previews e execução. Os números abaixo são observações do código atual, não novo balanceamento aprovado.

| Sistema | Fórmula atual / limite |
|---|---|
| Pesquisa | `ceil(base_cost × 1.7^nível)` e `ceil(base_work × 1.55^nível)` no catálogo atual; coeficientes pertencem à definição. |
| Efeitos | Bônus por nível × nível + marcos atingidos uma vez; efeitos somados entre tecnologias. |
| Construção | `ceil(base_cost × 1.6^n)`; `max(1, ceil(base_duration × 1.4^n / (1 + build_speed)))`; `n` inclui obras pendentes. |
| Produção de instalações | Base × `n × 1.08^(n−1)` × bônus aplicáveis × cobertura, limitada pelos insumos e, com todas as saídas cheias, pelo que as outras instalações usam ([economy.md](economy.md) 6). |
| Ciência | Taxa-base dos centros/laboratórios × `(1 + research)` × cobertura; capacidade agregada por domínio. |
| Slots de frotas em trânsito | `2 + fleet_slots_bonus`. |
| Limite colonial | `1 + int(colonies_bonus)`, considerando missões coloniais comprometidas. |
| Carga | Soma das capacidades dos hulls × `(1 + cargo_bonus)`. |
| Saque | Vitória atacante, até 25% de cada estoque, limitado pela carga sobrevivente; se ela não basta, todos os recursos são cortados na mesma proporção. |

`IMPLEMENTED`: no cálculo-base de viagem, combustível é `ceil(massa × distância × fator_do_modo / (eficiência_da_propulsão × densidade_do_combustível))`. Tempo-base: `max(1, round(distância × 180 × fator_do_modo / fator_de_velocidade))`. Movimento persistente usa modo `NORMAL`, aplica bônus `speed` ao ETA e `fuel` ao consumo; `TRANSPORT` também considera `transport`. Expedição acrescenta tempo próprio. Reserva de retorno é real; estes valores não vêm da geometria do mapa.

## 3. Decisões aprovadas

`APPROVED`: preservar regras existentes enquanto mudanças não forem autorizadas; Stargrave sem vitória automática e derrotável por preparação convencional e contramedidas. Nenhum dos novos parâmetros abaixo recebe aprovação por constar no GDD.

## 4. Mudanças propostas

| Hipótese do GDD | Estado | O que falta comprovar |
|---|---|---|
| Tier II em 1–3 dias; III em 4–10 dias; IV em 2–4 semanas; V em 4–8 semanas. | `PROPOSED` | Caminho completo, custos, infraestrutura e padrões de atividade. |
| Primeira Stargrave em 8–12 semanas. | `PROPOSED` | Semanas de um jogador comum. Cadeia implementada; pronta no dia 37,55 da [partida com guerra](match-with-a-war.md). Jogada também na [aceitação final](final-acceptance.md). |
| Stargrave equivalente a 30–50 Dominion em indústria, mais captura/infraestrutura. | `PROPOSED` | Custo econômico completo e contrajogo. |
| Preparação de bombardeio em 12–24 h. | `IMPLEMENTED`: 18 h a 1× | Janela de resposta e impacto offline. |
| Uma Stargrave operacional por império. | `PROPOSED` | Definição de operacional, perda, reconstrução e armazenamento. |

Não são prazos forçados, promessas de duração ou limites atuais do servidor.

## 4.1. Matriz de validação de Combat 3.0

`APPROVED` como plano: a [C3.0-D04 — matriz de cenários e gates de balanceamento](combat-balance-plan.md) organiza 18 casos de base, escolta, doutrina, interferência, escudo, interdição e Stargrave. Inclui composições de hulls com custos **atuais** de liga refinada/componentes e separa a comparação desses custos de ciência, combustível, tripulação, reposição, tempo e acesso por tier.

A [C3.0-D01 — escoltas](combat-formations.md) está `APPROVED` **como design**, inclusive o limite inicial de um redirecionamento por escolta/salva sujeito a simulação; [C3.0-D02 — targeting](combat-targeting.md) e [C3.0-D03 — contramedidas](combat-countermeasures.md) estão `APPROVED` como design. A C3.0-D04 **não** apresenta resultados de testes, win rates, metas aprovadas ou um simulador executado.

## 4.2. Hipóteses quantitativas C3.0-D06 — não são números aprovados

A [C3.0-D06-A–H](combat-operational-closures.md) foi aprovada como **design**, mas a confirmação explicitou que **os números continuam sujeitos a simulação**. Candidatos de ensaio: ruptura de escudos em **1,25×** de efetividade contra proteção energética e **0,80×** contra casco; interdição com atraso **até 25% do ETA original, limitado a 30 minutos**; máximo de **uma Stargrave em obra ou operacional por império** como regra inicial, não hard cap definitivo. Mesmo a degradação de um nível de qualidade EW demanda simulação e definição de contestação.

[C3.0-D07](combat-technical-contracts.md) aprovou como critérios de aceitação técnica os 16 cenários T01–T16, que complementam B01–B18. Custos, duração, consumo, HP, alcance, blindagem e efeitos planetários continuam `OPEN`.

## 4.3. Matriz experimental C3.0-D08 aprovada como método

`APPROVED` apenas como metodologia: [C3.0-D08-F/G](combat-stellar-disposition.md) compara três cenários (conservador/intermediário/elevado) de antiescudo e casco, atraso de interdição, preparação de ataque estelar, rendimento de salvamento e janela de estabilização. **Nenhum número é constante aprovada**. A recuperação segura, os três destinos e a ausência de autodestruição são **`APPROVED` como design**, não resultados medidos.

`APPROVED` como critérios de QA: [C3.0-D09](combat-stellar-custody.md) adiciona contratos T17–T32 para claims, reconstrução, repatriação, relíquia selada e idempotência. `APPROVED` como critérios documentais: [C3.0-D10](combat-custody-adjudication.md) adiciona T33–T48 para controle militar concorrente, unicidade e retries. `APPROVED` como plano de QA: [C3.0-D11](combat-custody-transfer.md) adiciona T49–T64 para transferências, cessões, extinção e espaço profundo. Os resultados estão em [starz-3-acceptance.md](../development/starz-3-acceptance.md). Na nova política de desenvolvimento não é necessário testar retrocompatibilidade com saves descartáveis; persistência e idempotência sob o novo schema continuam obrigatórias. Ver [D12](combat-implementation-plan.md). Custos, limiares de equilíbrio, penalidades, percentuais e duração final permanecem `OPEN`.

## 4.4. Passe de ritmo de 16/11/2026 (`IMPLEMENTED`, sujeito a ajuste)

Medido com [scripts/balance/simulate.py](../../scripts/balance/simulate.py): um planeta, sempre online, sem frotas, combate ou colônias, escolhas gulosas, usando as regras reais do motor. É régua de ritmo, não estratégia ótima; um jogador comum fica acima destes tempos.

| Marco | Antes | Depois | Hipótese do GDD |
|---|---|---|---|
| Tier II nos três domínios | 0,8 h | 1,1 d | 1–3 d |
| Tier III | 4 h | 5,2 d | 4–10 d |
| Tier IV | 6,4 h | 16,3 d | 2–4 semanas |
| Tier V | 22,6 h | 29,8 d | 4–8 semanas |
| Ciência da Stargrave | 23,4 h | 34,9 d | — |
| Stargrave montada (estimado, não simulado) | ~1 d | ~8 semanas | 8–12 semanas |

O que mudou:

- Custos e durações de instalações, tecnologias, naves e defesas do catálogo persistente × 35 ([rescale.py](../../scripts/balance/rescale.py)). Produção por minuto inalterada.
- Projetos únicos (avanços de tier e descobertas) com multiplicador extra por tier: III × 2, IV × 16, V × 14.
- Geração de energia cresce 15% por nível do gerador (`ENERGY_GROWTH`), só no universo persistente. Antes o Campo solar era ~3/4 de toda a Liga gasta.
- Distrito civil não exige trabalhadores (evita o travamento de habitação cheia). Desde 31/12/2026, o Poço de voláteis se constrói sem trabalhadores livres e os ocupa quando pronto; o último do planeta não pode ser demolido, mas a guerra ainda o destrói. Nova medição nessa data: os marcos do jogador guloso são os da coluna "Depois" de 4.8, medidos de novo em 01/01/2027.
- Stargrave: módulo custa 175.000 Liga + 110.000 Componentes, 6.000.000 de trabalho industrial; fase dura 3 dias.
- Tetos de estoque × 35; estoque inicial × 10.
- Velocidade do universo: `STARZ_SPEED` ([pace.py](../../starz/pace.py)). 1 é o ritmo projetado. Escala produção, pesquisa, construção, estaleiro, defesas, viagem, montagem estelar e, desde 31/12/2026, a proteção de iniciante, a energia da Stargrave e a preparação de bombardeio. Não escala janelas de custódia estelar. Ordens já emitidas mantêm o prazo recebido.

`OPEN` depois deste passe: colônias não entram na medição. Recrutamento e combustível foram tratados em 4.8; combate e saque, em 4.5 e 4.7.

## 4.5. Passe de combate de 16/11/2026 (`IMPLEMENTED`, sujeito a ajuste)

Medido com [scripts/balance/combat.py](../../scripts/balance/combat.py): duelos de orçamento igual (Liga + Componentes) resolvidos pelo código real de batalha, sem tecnologias.

Achados antes do ajuste:

- Defesas causavam cerca de o dobro de dano por custo das naves (13–15 contra 5–8 por 1.000). O Canhão de defesa pontual, a defesa mais barata, exigia 4× o orçamento do defensor para ser eliminado.
- Dominion (tier V) perdia para Leviathan e Spearhead (tier IV) no mesmo orçamento.
- Atlas causava 3,7 de dano por 1.000 e perdia para tudo.
- Nenhuma nave vencia enxames de naves leves; capitais causam 0,6× nelas.
- Em seis rodadas, forças de orçamento igual quase nunca se eliminam: o atacante precisa de 1,5–2× para vencer naves.

Ajustes aplicados no catálogo persistente:

| Unidade | Antes | Depois |
|---|---|---|
| Dominion | casco 1.400, escudo 240, dano 175 | casco 2.000, escudo 350, dano 260 |
| Atlas | casco 700, dano 35 (+50 de hangar), sem multiplicadores | casco 1.000, dano 95 (+50), leves × 1,8, médias × 1,0, capitais × 0,5 |
| Aegis | dano 55 | dano 70 |
| Canhão de defesa pontual | dano 12 | dano 8 |
| Bateria orbital de mísseis | dano 32 | dano 26 |
| Canhão eletromagnético pesado | dano 70 | dano 58 |

Resultado: Dominion empata com Leviathan por custo; capitais de linha eliminam Atlas; Atlas fica levemente à frente de Vanguard; leves seguem vencendo capitais de linha. Defesas ficam com 9,5–12 de dano por 1.000 contra 6–8 das naves.

Em 31/12/2026 o responsável escolheu a força da Stargrave: casco 160.000, escudo 40.000, subsistema 12.000, dano 2.500 e bombardeio 2.000 (4.9). Tecnologias, doutrinas, escoltas, mísseis e saque foram medidos em 4.7.

## 4.6. Sistemas com várias estrelas (`IMPLEMENTED`, sujeito a ajuste)

Efeito nos planetas, em 10.201 sistemas por semente (coordenadas de −50 a 50). "Antes" é o mesmo gerador com uma estrela em cada sistema.

| Semente | Estrelas | VIABLE | HOSTILE | UNINHABITABLE | Sistemas lidos para 200 mundos natais | Planeta VIABLE livre mais próximo: média / máximo |
|---|---|---|---|---|---|---|
| STARZ-PERSISTENT | uma (antes) | 53,5% | 24,8% | 21,7% | 388 | 0,22 / 1,41 |
| STARZ-PERSISTENT | uma a três | 53,0% | 25,3% | 21,7% | 395 | 0,21 / 1,41 |
| STARZ-SAMPLE-2 | uma (antes) | 52,7% | 25,1% | 22,2% | 382 | 0,21 / 1,00 |
| STARZ-SAMPLE-2 | uma a três | 52,3% | 25,6% | 22,2% | 382 | 0,22 / 1,00 |

Comando: `PYTHONPATH=tests .venv/bin/python -m tests.test_star_systems`. Sem afastar as órbitas, VIABLE cairia para 48,3% e 47,4%, e para 35% e 20% nos sistemas com duas e três estrelas. Por isso a órbita é multiplicada pela luminosidade total dividida pela da estrela principal.

## 4.7. Medição de combate (`IMPLEMENTED`; cinco números mudaram em 31/12/2026, aprovados pelo responsável)

Medido de novo em 31/12/2026, com os números novos. Comando: `python scripts/balance/warfare.py` (todas as tabelas; aceita o nome de uma seção). O defensor gasta sempre 357.000 de Liga + Componentes (10 Dominion), fora a munição das baterias. Células: valor perdido pelo defensor / pelo atacante; `V`, o atacante elimina tudo em seis rodadas; `D`, é eliminado. O limite de 100 naves por missão não é aplicado; o script marca com `*` as frotas que passam dele. Frota mista: 30% Dominion, 20% Leviathan, 10% Atlas, 20% Aegis, 20% Vanguard.

| Atacante (frota mista) | Defensor | 1× | 1,5× | 2× |
|---|---|---|---|---|
| sem tecnologia | frota mista | 57 / 57 | 90 / 37 | V 100 / 18 |
| Armas, Blindagem e Escudos 2 (ciência: 10.774) | mista, sem | 64 / 47 | V 100 / 26 | V 100 / 14 |
| as três no 5 (75.242) | mista, sem | V 100 / 26 | V 100 / 14 | V 100 / 9 |
| as três no 10 (1.143.442) | mista, sem | V 100 / 17 | V 100 / 8 | V 100 / 5 |
| as três no 5 | mista, as três no 5 | 57 / 57 | 90 / 38 | V 100 / 18 |
| só Armas 5 | mista, sem | V 100 / 44 | V 100 / 21 | V 100 / 11 |
| só Blindagem 5 | mista, sem | 62 / 44 | 90 / 29 | V 100 / 13 |
| só Escudos 5 | mista, sem | 60 / 47 | 90 / 31 | V 100 / 15 |
| Interceptação | frota mista | 44 / 65 | 71 / 44 | V 100 / 21 |
| Ruptura | frota mista | 53 / 62 | 81 / 39 | V 100 / 21 |
| antiescudo | frota mista | 47 / 60 | 76 / 44 | V 100 / 19 |
| padrão | 60% escudo planetário | 0 / 74 | 24 / 61 | 77 / 40 |
| antiescudo | 60% escudo planetário | 4 / 74 | 33 / 60 | 80 / 35 |
| padrão | defesa mista | D 18 / 100 | 42 / 77 | 87 / 42 |
| 70% Dominion + 30% Aegis, sem escolta | Leviathan | 61 / 60 | V 100 / 28 | V 100 / 15 |
| a mesma, com Coordenação de frota | Leviathan | 72 / 50 | V 100 / 17 | V 100 / 4 |

- **Tecnologias:** níveis iguais se anulam; uma vantagem de 5 níveis custa um quinto da frota e vale mais que 1,5× de naves. Armas ainda rende mais que Escudos, que agora fica perto de Blindagem.
- **Doutrinas e perfil:** Interceptação não superou a Equilibrada em nenhuma célula medida; antiescudo só superou o padrão contra 60% de escudo planetário carregado.
- **Escoltas:** Aegis protege capitais; com Sentinel e Atlas a tecnologia não mudou nenhuma célula.
- **Frotas mistas:** com o mesmo orçamento, a mista não eliminou nenhuma frota de um casco só nem defesa. Uma frota até o tier III (Aegis, Sentinel, Vanguard) perde menos valor do que tira de Leviathan (50 / 40) e de Dominion (50 / 38).

| Mísseis estratégicos contra defesa mista | 1 salva de 50 | 2 | 5 | 10 |
|---|---|---|---|---|
| sem interceptação: valor destruído (× custo dos mísseis) | 9% (0,4×) | 33% (0,8×) | 87% (0,9×) | 100% (0,5×) |
| 10% do orçamento em interceptação, 6 tiros cada | 0% | 9% (0,3×) | 73% (0,7×) | 100% (0,5×) |
| a mesma, 18 tiros cada | 0% | 0% | 56% (0,6×) | 100% (0,5×) |
| 25% em interceptação, 6 tiros cada | 0% | 0% | 46% (0,5×) | 100% (0,5×) |
| a mesma, 18 tiros cada | 0% | 0% | 0% | 86% (0,4×) |

- **Mísseis:** em nenhuma célula a salva destrói o que custa. Contra 94 níveis de instalações sem defesa, 1, 2 e 4 salvas derrubam 2, 4 e 8 níveis (44.851, 62.372 e 72.598) e custam 70.000, 140.000 e 280.000.
- **Interceptação:** nove sistemas com munição param uma salva inteira de 50. Quem ataca só passa quando a munição acaba, e cada interceptação gasta 140 de Liga + Componentes contra um míssil de 1.400.

| Saque a 5 sistemas, 2× o orçamento da defesa | Liga + Componentes | Outros recursos | Perda do atacante | Fusão |
|---|---|---|---|---|
| planeta vazio, 20 Wayfarer | 37.059 | 88.941 | 0 | 4.124 |
| defesa de 1 Dominion, 20 Wayfarer | 31.500 | 75.600 | 5.670 | 4.124 |
| defesa de 2,5 Dominion, 20 Wayfarer | 18.559 | 44.541 | 41.720 | 7.578 |
| defesa de 2,5 Dominion, 80 Wayfarer | 43.750 | 105.000 | 41.720 | 12.062 |
| defesa de 10 Dominion | sem vitória, sem saque | | 269.640 | 22.586 |

- **Saque:** 20 Wayfarer custam 37.800 e trazem 37.059 de Liga + Componentes e 88.941 de outros recursos de um planeta cheio e sem defesa. O limite agora é 25% de cada estoque: 43.750 é cerca de 1,4 h da produção de Liga + Componentes do planeta no dia 30. Uma defesa de 2,5 Dominion leva do atacante quase o mesmo valor.

Mudanças de 31/12/2026, uma de cada vez, com o número de antes só na memória do script (`warfare.py changes`):

| Mudança | Antes | Agora |
|---|---|---|
| Instalação cai com 2.000 de dano de míssil, não 200: uma salva | 25 níveis | 2 níveis |
| Míssil estratégico a 1.400, não 280: 5 salvas sem interceptação | 4,4× o custo | 0,9× |
| Interceptador derruba 6 por salva, não 2: 1 salva, 10% em interceptação | 18 de 50 | 50 de 50 |
| Carga da Wayfarer 6.300, não 180: 20 naves, defesa de 1 Dominion | saque 900 | saque 31.500 |
| Escudos a 25% por nível, não 7%: só Escudos 5, 1× | 57 / 55 | 60 / 47 |

O bombardeio da Stargrave continua a 200 de dano por nível.

A expedição rende 35 vezes mais (base 700, não 20) e continua limitada à carga: a Odyssey leva 30, então sozinha não ganha nada com a mudança; com uma Wayfarer na frota, o ganho cabe.

`PROPOSED`, com o efeito medido em memória (`warfare.py proposals`):

| Proposta | Hoje | Com a proposta |
|---|---|---|
| Antiescudo 1,6, não 1,25: 60% escudo planetário, 1,5× | 33 / 60 | 45 / 51 |
| Interceptação com +25% de dano em leves: mista contra mista | 44 / 65 | 47 / 65 (não basta) |

## 4.8. Recrutamento e combustível (`IMPLEMENTED`, sujeito a ajuste)

Comando: `python scripts/balance/logistics.py` (antes e depois; com dois fatores, tenta outros números). Mesmo planeta de 4.4. Medido de novo em 01/01/2027, depois que um processador com as saídas cheias deixou de gastar insumos sem uso e passou a trabalhar sem espera com o que outro processador faz na hora ([economy.md](economy.md) 6).

- Acolher um habitante: 2 Voláteis + 0,2 Componente → 40 + 4 (× 20).
- Refinaria, por minuto no nível 1: 10 iônico + 4 fusão → 1 + 0,4 (÷ 10). Estoque inicial: 4.000 + 1.000 → 400 + 100.
- O consumo de uma viagem não mudou: a volta é cotada de novo na hora, e uma frota que partiu com a reserva antiga ficaria presa se a viagem encarecesse.

| Marco (dias) | Antes | Depois | Variação |
|---|---|---|---|
| Tier II | 0,93 | 0,93 | 0,0% |
| Tier III | 5,03 | 5,03 | 0,0% |
| Tier IV | 15,91 | 16,11 | +1,2% |
| Tier V | 30,43 | 30,57 | +0,5% |
| Ciência da Stargrave | 35,54 | 36,11 | +1,6% |

`python scripts/balance/simulate.py 45` dá os mesmos dias da coluna "Depois". As duas colunas já têm o começo sem nada construído; o efeito dele está em [accelerated-match.md](accelerated-match.md).

O jogador guloso não varia de forma contínua. Medido antes de 31/12/2026: × 15, 18 e 22 dão até +8,5% no Tier V, × 25 dá +1,3%, e × 30 e 35 dão +10,2%.

| Antes → depois | Dia 2 | Dia 10 | Dia 30 |
|---|---|---|---|
| Frota e distância | 2 Horizon, 2 sistemas | 10 Vanguard + 5 Sentinel, 3 | 42 naves de linha, 5 |
| Viagem, em horas da refinaria nível 1 | 0,1 → 1,3 | 4,5 → 45,4 | 46,8 → 467,8 |
| Refinaria para uma viagem por dia | 1 → 1 | 1 → 2 | 2 → 10 |
| Essa refinaria, em horas de Liga + Componentes | 0 → 0 | 0 → 0,1 | 0,1 → 6,0 |
| Tripulação, em horas de Voláteis | 0,0 → 0,3 | 0,1 → 3,0 | 0,3 → 16,8 |
| Fusão no estoque / teto | 1% → 0% | 1% → 0% | 0% → 0% |
| Voláteis no estoque / teto | 16% → 16% | 75% → 49% | 83% → 10% |

| Ida e volta, em horas da refinaria nível 1 | 1 sistema | 3 | 5 | 10 |
|---|---|---|---|---|
| Horizon | 0,0 → 0,3 | 0,1 → 1,0 | 0,2 → 1,7 | 0,3 → 3,3 |
| Wayfarer | 0,1 → 0,8 | 0,2 → 2,4 | 0,4 → 4,0 | 0,8 → 8,0 |
| Leviathan | 0,5 → 4,9 | 1,5 → 14,7 | 2,5 → 24,5 | 4,9 → 48,9 |
| Dominion | 0,8 → 8,2 | 2,5 → 24,8 | 4,1 → 41,2 | 8,2 → 82,3 |

Com a refinaria da viagem diária, o consumo de Voláteis passa da produção em 33% no dia 10 e em 235% no dia 30 (o script imprime como −33% e −235% sem uso).

`OPEN`: sem frotas, o consumo de Voláteis das instalações passa da produção em 17% no dia 10 e em 88% no dia 30. O pacote colonial não foi escalado; das naves, só a carga da Wayfarer (4.7).

## 4.9. Força da Stargrave (`IMPLEMENTED`, conjunto B escolhido pelo responsável em 31/12/2026)

Comando: `python scripts/balance/stargrave.py [minutos entre batalhas]`. `STELLAR_RULES` tem o conjunto B; os outros existem só no script. Batalhas de seis rodadas em sequência, uma por hora. O dono ordena o conserto depois de cada batalha, e ele só vale se termina antes da seguinte ([Stargrave 4.6](stargrave.md)). Orçamentos em Dominion.

**O tiro segue de nave em nave** (31/12/2026, escolha do responsável): o dano que sobra quando um tiro da Stargrave destrói uma nave vai para a próxima. Nenhum número de `STELLAR_RULES` mudou, e nenhuma outra unidade ganhou isso.

- A próxima é escolhida como a primeira: menor casco no começo da rodada, ou a classe que a doutrina manda, e uma escolta ainda livre na salva entra na frente. Cada nave gasta do tiro o seu escudo e o casco vezes a blindagem; o escudo planetário e o perfil antiescudo contam no caminho.
- O tiro acaba na nave que não destrói, na última nave, ou no primeiro alvo quando ele é uma estrutura, outra Stargrave ou um subsistema mirado. Entre naves, passa por cima das estruturas.
- Um tiro continua a custar 400 de energia e a contar como um no relatório; `also_hit` diz quantas naves mais ele atingiu.

As tabelas abaixo foram medidas de novo com essa regra em 31/12/2026, menos onde dizem "antes da regra".

O B gasta até 3.600 de energia por batalha: 400 por tiro e 200 por rodada de escudo. A migração `d09000000001` leva as Stargraves que já existiam à nova escala, com a mesma fração de casco, escudo e subsistemas; a energia não muda.

| Conjunto | Casco / escudo / subsistema | Dano | Bombardeio |
|---|---|---|---|
| antes | 5.000 / 2.000 / 1.000 | 300 | 1.000 |
| A paridade | 80.000 / 20.000 / 16.000 | 2.500 | 1.000 |
| **B fortaleza (escolhido)** | 160.000 / 40.000 / 12.000 | 2.500 | 2.000 |
| C cerco | 16.000 / 6.000 / 2.000 | 700 | 4.000 |

| Menor orçamento que a para, de 2 em 2 acima de 20 (e o que perde) | antes | A | B | C |
|---|---|---|---|---|
| só Dominion, até 20 batalhas | 3 (1) | 32 (21) | 44 (35) | 7 (5) |
| frota mista, até 20 batalhas | 3 (1,9) | 36 (25,1) | 50 (39,1) | 9 (5,3) |
| mista com contramedidas, até 3 batalhas | 2 (0,5) | 26 (8,2) | 24 (11,8) | 5 (1,7) |
| mista com contramedidas, até 20 batalhas | 2 (0,5) | 19 (13,2) | 22 (13,2) | 5 (1,7) |
| Ataca 10 Dominion de defesas: destruída na rodada | 3 | 41 | 83 | 8 |
| Níveis de instalação por bombardeio, de 94 | 5 | 5 | 10 | 20 |
| Energia por batalha, de 9.000 úteis | 720 | 720 | 3.600 | 720 |

Antes da regra, um tiro destruía no máximo uma nave: seis por batalha, seja qual for o dano, e no conjunto B a frota mista precisava de 19 Dominion, ou de 9 com contramedidas.

Com o B:

- **Contramedidas:** a frota mista de 22 Dominion que mira armamentos e depois contenção a incapacita em 4 batalhas, uma por hora, e perde 60%. "Para" inclui incapacitar. A de 10, que antes bastava, agora é destruída em 2.
- **Ataques a cada 10 minutos** (`stargrave.py 10`): a energia não volta a tempo, e em até 20 batalhas bastam 40 Dominion, 42 de frota mista ou 22 com contramedidas.
- **Defesa do planeta:** na medição, a munição das baterias (seis tiros cada) dura só a primeira batalha. Contra estruturas a regra não muda nada.
- **Tecnologia da frota** (Escudos a 25% por nível):

| Menor orçamento, até 20 batalhas (e o que perde) | sem tecnologia | só Escudos 2 | só Escudos 5 | Armas, Blindagem e Escudos 1 | as três no 5 |
|---|---|---|---|---|---|
| só Dominion, Escudos a 7% | 44 (35) | 44 (33) | 44 (33) | 40 (35) | 30 (21) |
| só Dominion, Escudos a 25% | 44 (35) | 42 (34) | 40 (31) | 40 (32) | 28 (20) |
| frota mista, a 7% | 50 (39,1) | 50 (37,1) | 48 (44,9) | 46 (37) | 32 (28) |
| frota mista, a 25% | 50 (39,1) | 48 (41,9) | 46 (35) | 46 (35) | 32 (23,1) |

- **Energia:** segue `STARZ_SPEED`; a recarga de 2,5 h da tabela do script é a 1×.

### A frota mais barata que a para

Comando: `python scripts/balance/fortress.py` (10 min com 2,5 processadores). Medido em 31/12/2026: procura a frota mais barata, com ataques de hora em hora por até 20 h. Nível 5 é Armas, Blindagem e Escudos 5 e Doutrina naval 3; com mira, no controle.

| Dominion (e o que perde) | antes da regra | hoje |
|---|---|---|
| só Dominion, sem tecnologia: destruir | 43 (37) | **43 (42)** |
| só Dominion, nível 5: destruir | 23 (17) | **26 (22)** |
| melhor mista, nível 5, com mira: incapacitar | 2,4 (2,0) | **9,1 (8,1)** |
| melhor mista, nível 5, com mira: destruir | 5,0 (0,4) | **10,0 (5,0)** |
| melhor mista em 4 missões juntas: incapacitar | 1,9 (1,3) | 8,8 (7,8) |
| só Horizon, nível 5, com mira: incapacitar | 2,8 (2,6) | 11,9 (9,8) |
| só Vanguard, nível 5, com mira: incapacitar | 4,9 (4,7) | 19,5 (17,5) |
| melhor mista, com a energia já no piso: incapacitar | 2,2 (1,9) | 5,8 (0) |

O responsável escolheu esta regra em 31/12/2026: cerca de 40 Dominion para uma frota só de Dominion, e uma frota mista preparada de cerca de 10 para incapacitar.

O que a regra deixa como está ou piora:

- **Planeta só com naves:** a Stargrave o ataca uma vez por hora. Com frota mista de nível 5, 30 Dominion a destroem; 28 caem. Antes, 16 bastavam. Sem tecnologia, nem 40 bastam; antes, 20.
- **Energia:** quinze Horizon mandadas uma a uma, sem intervalo, ainda levam a energia de 10.000 ao piso, por 0,35 Dominion. Cada batalha custa um tiro e uma rodada de escudo.

Esses dois pontos foram medidos com `siege` e com batalhas de uma nave, fora das tabelas do script.

## 5. Dependências

Todas as especificações: [pesquisa](research.md), [economia](economy.md), [naves](ships.md), [defesas](defenses.md), [combate](combat.md), [Stargrave](stargrave.md) e [progressão](progression.md). Valores visuais não são dados de balanceamento militar.

## 6. Regras e contratos de validação

`IMPLEMENTED`: catálogos validam identificadores, referências, dependências cíclicas e efeitos suportados. Há testes do motor; isso não equivale a um simulador econômico-militar de longo prazo.

`PROPOSED`: `BalanceScenario` deve reutilizar as regras autoritativas, com estado inicial, seed, ações e resultados reproduzíveis. Comparar custos de construção, operação, reposição e logística, sem uma segunda implementação de fórmulas. Design e executáveis permanecem separados; uma tabela Markdown não altera YAML.

## 7. Considerações de balanceamento

`PROPOSED`: cenários industrial, científico, militar, equilibrado, corrida estelar, coalizão de contramedidas, inatividade, recuperação e sistema sem estrela. Medir retorno de investimento, tempo até desbloqueios, gargalos, eficiência militar por custo e concentração de poder. Coalizões militares ainda exigem mecânicas próprias antes de testes de execução real.

Critérios a validar: nenhuma rota impossível, recuperação econômica viável, especializações competitivas e derrota possível da Stargrave com custo e preparo proporcionais. Os limiares quantitativos desses critérios estão `OPEN`.

## 8. Questões abertas

`OPEN`: metas de ritmo por perfil de jogador, pressão de manutenção, valor de contramedidas, recuperação pós-guerra e estabilidade de economia multi-colônia. Os coeficientes atuais precisam de medição antes de qualquer promessa de equilíbrio. Não preencher lacunas com equivalências de arte ou nomes de classes.

## 9. Fontes

- [GDD §10–13](STARZ-GDD-v1.md), [progressão executável](../../starz/progression.py).
- [Simulação econômica](../../starz/simulation.py), [produção](../../starz/economy.py), [viagem](../../starz/travel.py).
- [Dispatch e retorno persistentes](../../starz/persistent/service.py), [combate](../../starz/persistent/combat.py), [validação de catálogos](../../starz/data.py).
- [Catálogos persistentes](../../persistent_data), [catálogos base](../../game_data).
