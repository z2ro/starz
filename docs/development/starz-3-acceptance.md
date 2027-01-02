# STARZ 3.0 — rastreabilidade da aceitação técnica

Execuções registradas em 08/11/2026; fechamento documental em 13/11/2026. **Validação composta concluída nos escopos abaixo; o comando `full` histórico retornou 1, não PASS. Este documento não aprova o lançamento.** A retomada documental não reexecutou as suítes.

Esta matriz relaciona os critérios aprovados [D07 T01–T16](../game-design/combat-technical-contracts.md), [D09 T17–T32](../game-design/combat-stellar-custody.md), [D10 T33–T48](../game-design/combat-custody-adjudication.md), [D11 T49–T64](../game-design/combat-custody-transfer.md) e [D04 B01–B18](../game-design/combat-balance-plan.md) aos testes executáveis e resultados preservados. Aprovações posteriores do responsável autorizam implementação, coeficientes experimentais, custódia orbital, encerramento de reivindicações contestadas com nova tentativa manual, cessão bilateral, retirada física e repatriação do núcleo. As antigas proibições de execução restritas à etapa documental são históricas; não constituem evidência de testes.

## Situação em 31/12/2026

| PASS | PARTIAL | BLOCKED | WAIVED | Total |
|---|---|---|---|---|
| 79 | 0 | 0 | 3 (T31, T33, T59) | 82 |

Os 34 cenários que passaram de PARTIAL a PASS nesta data têm evidência dos aliases AG, AS, AB, CI, SB e SG, executada em 31/12/2026 com PostgreSQL 17. T33 e T59 foram dispensados por decisão de 31/12/2026. As demais linhas conservam a evidência anterior.

O jogo terminado foi jogado em sete partes em 1 e 2 de janeiro de 2027: [aceitação final](../game-design/final-acceptance.md). Esse registro não muda o estado de nenhuma linha desta matriz.

## Significado dos estados e limites

- **PASS:** um teste identificado e executado comprova diretamente o comportamento delimitado, na revisão de código daquela execução. Não significa aprovação de todo o subsistema, de todos os modos de falha ou da versão final atual.
- **PARTIAL:** existe cobertura executada relacionada, mas falta o cenário exato, a camada de integração ou a reexecução necessária. O nome de um teste, por si só, nunca comprova aceitação.
- **BLOCKED:** o cenário completo depende de um contrato funcional deliberadamente não suportado. Um teste que comprova a recusa segura não torna a operação indisponível implementada.
- **WAIVED:** o responsável dispensou expressamente o cenário; a linha dá o motivo. Em T31, a dispensa abrange a compatibilidade com saves obsoletos de desenvolvimento descartável. Persistência, identidade e reprocessamento correto durante a execução continuam obrigatórios.

As fixtures de CPU exercitam funções reais das regras com fronteiras sintéticas de ORM e sessão. Não comprovam bloqueios do PostgreSQL nem durabilidade após queda do processo. As fixtures PG são isoladas e sintéticas. O teste de derrota real constrói, comissiona, movimenta e derrota uma Stargrave por ordens reais; os demais testes que posicionam um destroço sintético comprovam custódia ou transporte, não derrota em combate.

## Evidências de execução

Os artefatos em `.qa/` são evidências locais ignoradas pelo Git, não fixtures versionadas. Preserve suas assinaturas de código ao usar resultados em cache. Resultados históricos de escopos reduzidos não são somados para declarar aprovação da suíte completa atual.

| Etapa | Resultado observado | Evidência e ressalva |
|---|---|---|
| P0 referência inicial | Conteúdo PASS; CPU 83 PASS; PG 32 PASS | [Resumo](../../.qa/runs/starz3-p0/summary.json). Referência anterior à nova implementação. |
| P1 | 12 testes direcionados PASS | [Log](../../.qa/runs/starz3-p1/unittest.log). Catálogo e progressão, não ativação de operações. |
| P2 regras | 31 testes CPU PASS | [Log](../../.qa/runs/starz3-p2-combat/unit-final.log). |
| P2 ordens | 3 testes PG PASS | [Log](../../.qa/runs/starz3-p2-orders/backend-db.log). |
| P3 inicial | 5 PG PASS, 2 ERROR | [Log original](../../.qa/runs/starz3-p3-db/backend-db.log). Falha de autoflush no comissionamento; esta execução não foi aprovada. |
| P3 reexecução do comissionamento | Os 2 casos PG que falharam obtiveram PASS | [Log direcionado](../../.qa/runs/starz3-p3-commission/backend-db.log). Correção verificada de forma direcionada, não reexecução dos sete casos. |
| P3 concorrência | 2 corridas PG PASS | [Log](../../.qa/runs/starz3-p3-concurrency/backend-db.log). Corrida de reserva estelar e colonização. |
| P4 regras | 54 testes CPU PASS | [Log](../../.qa/runs/starz3-p4-combat/cpu-final.log). Inclui testes de regressão relacionados. |
| P4 operações | 2 + 2 casos PG PASS | [Viagem e derrota](../../.qa/runs/starz3-p4-db/backend-db.log), [órbita e bombardeio](../../.qa/runs/starz3-p4-orbital/backend-db.log). |
| P4 inteligência | 4 testes CPU PASS | [Log](../../.qa/runs/starz3-p4-intelligence/unit.log). |
| P5 integração inicial | 7 casos PG PASS; tempo do unittest: 335.546 s | [Log](../../.qa/runs/starz3-p5-db/backend-db.log), [resumo do executor](../../.qa/runs/starz3-p5-db/summary.json). O tempo de 339.092 s do executor inclui preparação e encerramento. Cobre cinco casos de custódia e dois de transporte físico do núcleo. |
| P5 transporte de módulos | 2 testes CPU PASS | [Log](../../.qa/runs/starz3-p5-modules/unit.log). |
| P5 transporte inicial do núcleo | 10 testes CPU PASS | [Log](../../.qa/runs/starz3-p5-transport/cpu-initial.log). As correções posteriores de segurança do transporte exigem evidência mais recente. |
| P5 correções de segurança e privacidade da custódia | 20 testes CPU PASS, 0.189 s | Executados na sessão de implementação; não foi criado log separado. Incluem chegadas hostis vencidas, substituição de ofertas e privacidade da localização para o proprietário histórico. **Os casos PG novos ou alterados não foram reexecutados nas evidências acima.** |
| P6 amostras experimentais do resolvedor | 327 linhas; 288 registradas como verificadas por repetição; `balanced: false` | [Resultados](../../.qa/runs/starz3-balance/results.json), [gerador](../../scripts/starz3-balance.py). As amostras não certificam taxa de vitória ou equilíbrio econômico. |

O resultado inicial de sete casos P5 antecede as correções de segurança. O fechamento usa as execuções posteriores abaixo, sem transformar a interrupção do `full` em aprovação integral.

| Fechamento | Resultado observado | Evidência |
|---|---|---|
| `full` | CPU Python 183 PASS; frontend 366 PASS / 1 FAIL; Chromium 198 PASS; typecheck/build e demais checks aprovados; PostgreSQL interrompido após 44 aprovações pelo limite de 900 s | [Resumo original](../../.qa/runs/2026-11-08T14-33-32-097Z-128194/summary.json). Saída 1 preservada. Nenhum skip. |
| Complemento PostgreSQL | 13 PASS, 308,182 s; cobre os casos ainda não concluídos, inclusive empate temporal em ambas as ordens de UUID | [Seleção dos casos](../../.qa/runs/starz3-final-db-remaining/selection.json), [resumo](../../.qa/runs/starz3-final-db-remaining/summary.json). Junto às 44 aprovações: os 57 casos do lote foram executados com sucesso. |
| Oferta recebida, privacidade e fixtures isolados por teste | 3 PG PASS, 58,468 s | [Resumo](../../.qa/runs/starz3-final-closures/summary.json), [log PG](../../.qa/runs/starz3-final-closures/backend-db.log). Aceite com descritor mínimo, retirada cedida e retenção segura após perder a origem. |
| Paridade frontend corrigida | 4 PASS, zero falhas, 1,992 s | [Resumo final](../../.qa/runs/starz3-final-parity-fixed/summary.json). Expectativas antigas da Galáxia corrigidas; seletor delimitado ao badge; verificação de dados físicos ocultos mantida. A tentativa anterior de fechamento ainda falhou por seletor ambíguo e não é contada como PASS. |
| Custódia após oferta recebida | 21 CPU PASS, 0,196 s | Resultado registrado na sessão de implementação, sem log separado. Não substitui a evidência PG acima. |

A alteração final de paridade é restrita ao teste e não muda a aplicação capturada. Os casos frontend não são somados novamente quando reexecutados. A existência de evidência composta não significa que um novo `full` retornou zero ou que todos os critérios T01–T64/B01–B18 receberam PASS. O código integrado foi preservado no checkpoint `15dc3c2`.

## Chave das referências de testes

As referências abaixo usam `alias.method` e apontam para a classe exata de unittest nesta tabela. Os identificadores dos métodos são nomes de testes executáveis, não novos IDs de aceitação.

| Alias | Origem / classe |
|---|---|
| C3 | [test_combat3.py](../../tests/test_combat3.py), `Combat3` |
| CO | [test_combat3_orders.py](../../tests/test_combat3_orders.py), `CombatOrders` |
| CI | [test_combat3_intelligence.py](../../tests/test_combat3_intelligence.py), `ElectronicIntelligence` |
| SP | [test_stellar_projects.py](../../tests/test_stellar_projects.py), `StellarProjects` |
| SR | [test_stellar_projects.py](../../tests/test_stellar_projects.py), `StellarRules` |
| SD | [test_stellar_delivery.py](../../tests/test_stellar_delivery.py), `StellarDelivery` |
| SG | [test_stargrave.py](../../tests/test_stargrave.py), `Stargrave` |
| SO | [test_stargrave_operations.py](../../tests/test_stargrave_operations.py), `StargraveOperations` |
| CR | [test_stellar_custody.py](../../tests/test_stellar_custody.py), `CustodyRules` |
| CP | [test_stellar_custody.py](../../tests/test_stellar_custody.py), `CustodyPersistence` |
| TR | [test_stellar_transport.py](../../tests/test_stellar_transport.py), `StellarTransport` |
| TP | [test_stellar_transport.py](../../tests/test_stellar_transport.py), `CoreTransportPersistence` |
| AG | [test_acceptance_gaps.py](../../tests/test_acceptance_gaps.py), `CoresAndOrders` |
| AS | [test_acceptance_gaps.py](../../tests/test_acceptance_gaps.py), `ServerProcess` |
| AB | [test_acceptance_gaps.py](../../tests/test_acceptance_gaps.py), `Balance` |
| SB | [test_stargrave_strength.py](../../tests/test_stargrave_strength.py), `Battles` |

## T01–T16 — combate, eventos e identidade estelar

| ID | Status | Evidência executável | Limite restante / escopo exato |
|---|---|---|---|
| T01 | PASS | AG.test_T01_an_attack_without_the_new_fields_is_a_conventional_battle_and_comes_back; AG.test_T01_an_attack_without_the_new_fields_is_interdicted_once_and_only_on_arrival | A ordem sem `combat`, `chain_id`, `interdiction_applied` e `departure_planet` dá em PG a mesma batalha, perdas e retorno que a ordem completa. Com uma plataforma em interdição, as duas atrasam uma vez na chegada e não atrasam na volta; uma plataforma ligada depois da batalha não muda nada. Leitura de 31/12/2026: a interdição vale também para a ordem sem os campos novos; "indevida" é a que age duas vezes, na volta ou depois da chegada resolvida. |
| T02 | PASS | CO.test_T02_dispatch_validates_freezes_and_duplicate_cannot_spend | Payload de doutrina e perfil congelado, propriedade e recusa de despacho ou pagamento duplicado verificados em PG. |
| T03 | PASS | C3.test_b11_ew_source_lost_next_salvo_and_no_secret_telemetry | A perda do emissor passa a valer no snapshot da salva seguinte. |
| T04 | PASS | C3.test_b11_b12_pure_ew_presence_redundancy_and_resistance; CI.test_transit_remote_or_multiple_emitters_do_not_invent_protection | Múltiplos emissores reais não acumulam interferência indefinidamente. |
| T05 | PASS | C3.test_b11_b12_pure_ew_presence_redundancy_and_resistance | Resistência determinística e disparos preservados; os coeficientes continuam experimentais. |
| T06 | PASS | C3.test_b13_single_budget_planet_naval_shield_hull_and_armor; C3.test_b10_b13_actual_generator_charge_and_ammo_persist_once | Escudo compartilhado, escudo naval e casco usam um único orçamento, com carga e munição reais. |
| T07 | PASS | C3.test_interdiction_platform_targetable_without_conventional_fire; CO.test_T07_T08_T09_interdiction_once_then_peace_and_return | A plataforma em interdição continua sendo alvo válido, sem disparos convencionais. |
| T08 | PASS | CO.test_T07_T08_T09_interdiction_once_then_peace_and_return | Uma sucessora, sem nova compra de combustível, com trânsito preservado. |
| T09 | PASS | CO.test_T07_T08_T09_interdiction_once_then_peace_and_return | Sem novo atraso; a paz impede o combate e permite o retorno. |
| T10 | PASS | SD.test_T10_two_empires_cannot_reserve_same_star_concurrently | Corrida PG real de reserva entre dois impérios. |
| T11 | PASS | SD.test_T11_colonization_and_reservation_are_atomic_competitors | Corrida PG real entre captura e colonização; um único compromisso válido. |
| T12 | PASS | AG.test_T12_a_connection_that_dies_in_the_commit_of_a_delivery_delivers_once | A conexão morre dentro do COMMIT da entrega: nenhuma tabela muda, e o tick seguinte entrega módulo e carga uma vez. |
| T13 | PASS | SO.test_conventional_fleet_can_defeat_real_commissioned_unit_without_containment; CP.test_paid_construction_real_move_conventional_defeat_claim_and_relic | Construção paga real e derrota por 48 Leviathans convencionais, sem substituir a Stargrave por um hull convencional ampliado. |
| T14 | PASS | SG.test_sealed_units_never_regenerate_or_move_and_view_keeps_defeat_time; CP.test_paid_construction_real_move_conventional_defeat_claim_and_relic | Destroço seguro, identidade estelar preservada, energia militar zerada e movimento bloqueado. |
| T15 | PASS | AS.test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once | Servidor real morto com SIGKILL no meio do tick e mais três vidas: cada ordem resolvida uma vez. |
| T16 | PASS | AS.test_T16_neither_the_log_nor_an_answer_shows_the_technology_of_an_enemy, test_T16_a_report_without_ships_is_the_same_with_and_without_electronic_warfare; CI.test_only_a_report_that_saw_the_ships_tells_the_player_of_interference; [battle_secrecy.test.tsx](../../tests/battle_secrecy.test.tsx) | Depois de uma espionagem e de uma batalha com guerra eletrônica, nenhum nível do inimigo aparece no log do servidor, com falha provocada no heartbeat, nas respostas dos GET de `/api/` a cada lado, na prévia de missão do atacante, nem nos relatórios desenhados em jsdom. `/api/state`, `/api/universe` e `/api/universe/stellar` são recusadas para o planeta inimigo. No relatório de batalha, cada nave do inimigo tem só `id`, `type`, `hp`, `kind` e `class`. Num RECON e numa ESPIONAGE de qualidade 0, com as naves desconhecidas, as respostas de todos os GET de `/api/` e a prévia de missão são iguais com e sem guerra eletrônica do inimigo, também quando foi ela que baixou a qualidade de 1 para 0; os IDs aleatórios das ordens e dos relatórios novos são comparados pela ordem em que aparecem, e a lista de jogadores sem a ordem. **Decisões de 31/12/2026:** (1) o relatório de batalha pode dizer que a guerra eletrônica degradou a doutrina, porque a nave que interfere está na batalha e é vista; (2) quando as naves de uma observação são desconhecidas, `interference` é `null` com e sem interferência, também em relatórios já gravados, e quando foram vistas, mesmo por estimativa, o campo fica como está; (3) a carga que resta nos escudos depois de uma batalha continua no relatório. **Não coberto:** numa observação de Stargrave (`scope: stellar`) as naves são sempre desconhecidas e o campo é sempre `null`, mas qualidade 1 com `detected: false` só ocorre com interferência, porque a detecção não segue a queda de qualidade. |

## T17–T32 — núcleo seguro e destinos

| ID | Status | Evidência executável | Limite restante / escopo exato |
|---|---|---|---|
| T17 | PASS | CP.test_paid_construction_real_move_conventional_defeat_claim_and_relic | Combate real produz o mesmo núcleo e fonte estelar selados, sem energia militar. |
| T18 | PASS | AS.test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once | Dono sem acesso há 300 dias e servidor reiniciado: destroço e estrela sem mudança. |
| T19 | PASS | SG.test_sealed_units_never_regenerate_or_move_and_view_keeps_defeat_time; SG.test_owner_hostility_operation_conflict_and_due_time | Vitória ou propriedade não permite ativar uma unidade selada sem reconstrução. |
| T20 | PASS | AG.test_T20_two_empires_that_claim_one_core_at_the_same_instant | Dois impérios em duas conexões: uma operação. O segundo é recusado por não possuir o planeta; ver T33. |
| T21 | PASS | CR.test_loss_of_military_presence_does_not_leave_pending_claim | A perda de presença militar local encerra a tentativa sem transferir custódia; verificação em CPU. |
| T22 | PASS | AG.test_T22_T45_two_destinations_at_the_same_instant_move_one_core | Reconstrução e repatriação ao mesmo tempo, em duas conexões: uma operação, módulos e combustível de uma só. |
| T23 | PASS | CR.test_rebuild_consumes_five_local_paid_modules_preserving_original_history_and_identity; CP.test_real_colony_transport_then_rebuild_uses_same_core_and_immutable_factory_origin | A conclusão reprocessada consome cinco módulos físicos de reposição uma única vez, preservando o histórico do projeto original. |
| T24 | PASS | AG.test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back | Jornada em PG: conexão morta no COMMIT da coleta, frota retida com a reserva de combustível zerada no banco, retorno e segunda viagem concluída. |
| T25 | PASS | AG.test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back | Mesma fonte, sistema, IDs e dados de planetas antes e depois; estoques do núcleo sem alteração. |
| T26 | PASS | AG.test_T26_T42_T54_an_old_offer_a_lost_answer_and_a_relic | As nove ações de custódia e três da Stargrave recusadas para o dono e para um inimigo, sem mudança em tabela alguma; energia zero e estrela ausente após 30 dias. |
| T27 | PASS | CR.test_cancel_rebuild_releases_unconsumed_modules_without_refund; TR.test_recall_after_pickup_backtracks_then_tows_same_core_home_without_refund | Sem reembolso da fabricação; o rebocador consumido permanece consumido; o núcleo embarcado retorna fisicamente. Verificações CPU não substituem durabilidade após queda. |
| T28 | PASS | tests/test_star_systems.py: SeveralStars.test_T28_the_capture_of_a_system_with_several_stars_changes_no_table | Em PG, a recusa de sistemas com duas e com três estrelas deixa todas as tabelas iguais; a mesma ordem é aceita quando o sistema tem uma estrela. Acrescentado em 31/12/2026, depois da execução registrada acima. |
| T29 | PASS | SD.test_T12_all_phases_real_delivery_and_removal_at_stabilization | O snapshot real da galáxia indica ausência da estrela após a fase 2, preserva planetas e recusa colonização. |
| T30 | PASS | AG.test_T30_a_conquest_ends_without_custody_after_peace_or_without_ships | Paz ou saída das naves um segundo antes do fim: a conquista falha e o custodiante continua. |
| T31 | WAIVED | Política de saves descartáveis de desenvolvimento aprovada pelo responsável; verificações de instalação limpa nas fixtures PG | Sem promessa de suporte a saves antigos ou backfill. A correção durante a execução continua obrigatória. |
| T32 | PASS | CP.test_paid_construction_real_move_conventional_defeat_claim_and_relic; TP.test_physical_repatriation_native_dispatch_offline_ticks_reinstalls_once_and_returns_fleet | Ticks repetidos deixam um único efeito de recuperação da relíquia ou reinstalação. Alterações posteriores de código ainda exigem a reexecução final. |

## T33–T48 — adjudicação e persistência

| ID | Status | Evidência executável | Limite restante / escopo exato |
|---|---|---|---|
| T33 | WAIVED | CP.test_same_actor_concurrent_claims_and_destinations_have_one_effect | **Dispensado em 31/12/2026.** Só o dono do planeta em cuja órbita o núcleo está pode reivindicá-lo, por isso dois impérios nunca podem reivindicar o mesmo núcleo ao mesmo tempo. T20 cobre os dois pedidos simultâneos. |
| T34 | PASS | CR.test_due_real_hostile_fleet_or_stellar_arrival_contests_for_both_uuid_orders; CR.test_real_battle_before_or_after_claim_due_never_awards_custody_ahead_of_hostilities | As correções mais recentes em CPU cobrem ambas as ordens de UUID e funções reais de combate. CP.test_same_tick_real_hostile_attack_cannot_lose_contestation_to_claim_uuid passou no complemento PG, com ambas as ordens de UUID e sem adjudicação antes das hostilidades. |
| T35 | PASS | CR.test_claim_is_timed_replayed_once_and_conflicting_key_is_rejected; CP.test_actual_tick_claim_cession_private_views_and_cancel_replay | O mesmo pedido recebe resposta estável, sem segunda operação ou custo. |
| T36 | PASS | CR.test_claim_is_timed_replayed_once_and_conflicting_key_is_rejected; CR.test_ledger_provenance_is_once_and_rejects_conflicting_reuse | Reutilização conflitante recusada sem aplicar outro efeito. |
| T37 | PASS | CR.test_loss_of_military_presence_does_not_leave_pending_claim | Verificação CPU de ausência de transferência de custódia quando a presença é perdida antes do commit. |
| T38 | PASS | AG.test_T38_T49_T50_T52_battles_over_cores_in_custody | Órbita perdida depois da conclusão: a custódia continua e uma operação nova é recusada. |
| T39 | PASS | CR.test_t39_third_empire_cannot_accept_cancel_or_claim_another_offer; CP.test_t39_postgres_third_party_cannot_change_custody | PostgreSQL isolado: terceiro não aceita, cancela, reivindica nem oferece usando IDs válidos; sessões independentes confirmam núcleo, operações, ledger e estoques inalterados, e o destinatário legítimo aceita posteriormente. Teste CPU também cobre conquista e reutilização de chave. |
| T40 | PASS | CP.test_same_actor_concurrent_claims_and_destinations_have_one_effect | Um único destino ativo e um conjunto de efeitos na corrida PG real entre reconstrução e relíquia. |
| T41 | PASS | AG.test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back | Rebocador e combustível consumidos não voltam nem são cobrados de novo. A reconstrução consome os cinco módulos de uma vez, sem consumo parcial. |
| T42 | PASS | AG.test_T26_T42_T54_an_old_offer_a_lost_answer_and_a_relic; AS.test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once | Resposta perdida depois do COMMIT, no pedido e no tick, e servidor morto depois do COMMIT, com a conexão do cliente já fechada: a mesma chave encontra uma operação e um pagamento. |
| T43 | PASS | AG.test_T43_the_composite_keys_refuse_a_row_of_another_universe | As 18 FKs compostas com `universe_id` das seis tabelas estelares recusam em PG uma linha de outro universo. |
| T44 | PASS | AS.test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once | Quatro processos do servidor seguidos, todos mortos com SIGKILL, com um destroço selado: a linha do núcleo não muda. |
| T45 | PASS | AG.test_T22_T45_two_destinations_at_the_same_instant_move_one_core | Repatriação e retirada ao mesmo tempo, em duas conexões: uma frota parte. |
| T46 | PASS | AG.test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back | A galáxia gerada depois da reinstalação mostra a estrela presente, com o mesmo ID e uma só fonte. Ela volta livre, sem reserva, e o sistema mostra de novo a viabilidade dos planetas. |
| T47 | PASS | CR.test_historical_non_custodian_cannot_track_unknown_recipient_orbit; CR.test_historical_owner_view_has_roles_but_no_private_payload_stocks_or_offers; CP.test_t47_authenticated_http_custody_privacy | PostgreSQL descartável e três sessões HTTP autenticadas independentes verificam dados próprios, oferta com localização desconhecida ocultada, ausência de núcleo e operação para terceiro, recusa de IDs alheios e estado persistente inalterado. Não é teste de navegador. |
| T48 | PASS | AG.test_T48_a_downgrade_with_a_pending_operation_changes_nothing | Downgrade real em PG para `d05e00000001` e para `base` com reivindicação pendente: recusado, dados e colunas iguais, e a reivindicação termina. |

## T49–T64 — custódia confirmada, transferências e limites espaciais

| ID | Status | Evidência executável | Limite restante / escopo exato |
|---|---|---|---|
| T49 | PASS | AG.test_T38_T49_T50_T52_battles_over_cores_in_custody | O antigo custodiante vence a batalha na órbita e não recebe núcleo, Stargrave ou estrela. |
| T50 | PASS | AG.test_T38_T49_T50_T52_battles_over_cores_in_custody | O antigo custodiante chega no instante final da conquista: operação `contested`, custódia sem mudança. |
| T51 | PASS | CR.test_conquest_needs_war_and_its_own_window | Nova janela e um único commit de custódia; fonte e unidade preservadas. Evidência CPU, não cenário PG separado e incondicional de conquista. |
| T52 | PASS | AG.test_T38_T49_T50_T52_battles_over_cores_in_custody | Órbita perdida seis horas antes do fim: a conquista falha. |
| T53 | PASS | CR.test_cession_requires_acceptance_peace_and_grants_only_core_pickup | Oferta não aceita mantém a custódia inalterada. |
| T54 | PASS | AG.test_T26_T42_T54_an_old_offer_a_lost_answer_and_a_relic | Aceite de oferta retirada, depois do início de outro destino, recusado sem mudança. Aceite e cancelamento simultâneos: só um conclui. |
| T55 | PASS | CR.test_offer_cannot_immunize_core_from_authorized_conquest_in_either_order; CP.test_offer_and_conquest_after_cession_cannot_overwrite_each_other | CPU agora comprova que conquista autorizada substitui ofertas não aceitas em ambas as ordens. O teste PG atualizado passou entre as 44 aprovações do lote abrangente, comprovando a exclusividade e a ausência de imunidade indefinida por oferta. |
| T56 | PASS | test_empire_lifecycle.Extinction.test_edge_of_365_days_and_everything_that_ends; SG.test_sealed_units_never_regenerate_or_move_and_view_keeps_defeat_time | Um segundo antes de 365 dias o império ainda existe. Critério alterado pela decisão de 30/12/2026. |
| T57 | PASS | test_empire_lifecycle.Stars.test_a_sealed_core_stays_and_another_empire_claims_it; test_empire_lifecycle.Stars.test_an_operational_stargrave_becomes_a_wreck_that_another_empire_claims | O núcleo do império extinto fica sem custodiante e outro império o reivindica pelo fluxo existente. |
| T58 | PASS | AG.test_T58_a_fleet_at_another_planet_of_the_same_system_claims_nothing | Frota em outro planeta do mesmo sistema: recusada. Depois de chegar à órbita, a reivindicação conclui. |
| T59 | WAIVED | CR.test_stabilization_presence_deep_space_and_existing_claims_are_enforced | **Dispensado em 31/12/2026.** O jogo não tem presença, combate nem custódia em espaço profundo, entre os sistemas. Existe recusa por falta de âncora; recuperação de transportador retido é um estado de segurança, não gameplay em espaço profundo. |
| T60 | PASS | AG.test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back | Chegada repetida como ordem nova: é posta de lado com o erro, e nenhuma outra linha do banco muda. |
| T61 | PASS | CR.test_hostile_real_stellar_contest_terminates_without_transfer_and_allows_manual_retry | Reivindicação vencida e contestada torna-se terminal sem conceder custódia; nova tentativa manual recebe nova janela. |
| T62 | PASS | CR.test_claim_is_timed_replayed_once_and_conflicting_key_is_rejected; CR.test_ledger_provenance_is_once_and_rejects_conflicting_reuse | Uma única custódia ou efeito sob reprocessamento; sem segunda titularidade ou recompensa. |
| T63 | PASS | CP.test_t63_postgres_cross_universe_custody_isolation; CP.test_t63_order_fk_migration_preserves_valid_orders_and_downgrade; CP.test_t63_order_fk_migration_rejects_inconsistent_existing_order | PostgreSQL descartável: comandos e referências cruzadas foram rejeitados sem efeitos parciais; cessão interna funcionou. FK composta validada protege ordens; upgrade preserva dados válidos, recusa inconsistências sem modificá-las e downgrade remove somente a nova FK. |
| T64 | PASS | CP.test_t64_browser_cession_privacy | Chromium com três contextos autenticados, FastAPI real e PostgreSQL temporário: A e B veem os controles autorizados; C não vê oferta nem núcleo ao navegar, trocar conta ou usar IDs conhecidos. Recusas preservam operações, ledger, estoques e ordens. |

## B01–B18 — invariantes funcionais e evidências de balanceamento

Um PASS nesta tabela aceita apenas a invariante técnica identificada. **Nenhuma linha certifica coeficientes de produção ou equilíbrio do endgame.** O artefato experimental contém B02=39, B03=39, B04=39, B05=36, B13=42, B15=60, B16=36 e B17=36 linhas. Apenas 288 são registradas como verificadas por repetição; as outras 39 são amostras complementares. Custos apenas de hull excluem pesquisa, combustível, infraestrutura, manutenção e tempo de reposição. As amostras B16 do resolvedor não comprovam autorização por inteligência; ela possui testes separados.

| ID | Status | Evidência executável / amostra | Escopo ainda não coberto |
|---|---|---|---|
| B01 | PASS | C3.test_b01_frozen_legacy_report_and_persistent_state | Quatro resumos congelados do resolvedor convencional e de seu estado. Sem promessa para formatos obsoletos de save. |
| B02 | PASS | AB.test_B02_the_modifiers_decide_without_a_doctrine | Sem doutrina, nos dois lados: restam 4 Horizon; sem os modificadores da Vanguard, 7. |
| B03 | PASS | AB.test_B03_a_doctrine_costs_only_where_there_is_a_choice | Contra uma só classe as três doutrinas dão o mesmo resultado. Em frota mista, Interceptação e Ruptura destroem menos valor que a Equilibrada. Nove Vanguard destroem mais que seis. |
| B04 | PASS | AB.test_B04_the_class_decides_and_the_name_does_not | Nos dois lados, trocar o nome do Leviathan não muda a batalha; trocar a classe muda. |
| B05 | PASS | AB.test_B05_escorts_take_the_shots_and_the_science_ship_lives | Com `fleet_coordination` a Odyssey do lado das Sentinel sobrevive, e a perda desse lado cai do custo dela para zero. |
| B06 | PASS | C3.test_b06_one_redirect_recalculates_class_and_no_recursion; C3.test_b06_projected_dead_escort_cannot_redirect | Um redirecionamento elegível, dano pela classe efetiva e ausência de recursão. |
| B07 | PASS | C3.test_b07_simultaneous_death_preserves_planned_fire; C3.test_b07_escort_dies_after_redirect_and_fires_only_current_salvo | Tiros já planejados são preservados na morte simultânea; a perda passa a valer nas salvas seguintes. |
| B08 | PASS | C3.test_b08_local_garrison_only_and_research_gate | Associação real ao planeta, exclusão de trânsito e requisito científico exercitados em fixtures CPU das regras. |
| B09 | PASS | C3.test_b09_doctrines_fallback_and_ties | Preferência de classe pretendida, classificação determinística e fallback convencional. |
| B10 | PASS | C3.test_b10_ammunition_once_and_empty_battery; C3.test_b10_b13_actual_generator_charge_and_ammo_persist_once | Sem disparos com munição vazia; um único gasto real de escudo e munição. |
| B11 | PASS | C3.test_b11_b12_pure_ew_presence_redundancy_and_resistance; C3.test_b11_ew_source_lost_next_salvo_and_no_secret_telemetry | Emissor físico, resistência, perda na salva seguinte e sigilo; sem aprovação de eficácia ou balanceamento. |
| B12 | PASS | CI.test_B12_new_observation_degraded_only_with_local_living_odyssey; CI.test_transit_remote_or_multiple_emitters_do_not_invent_protection | Apenas novas observações, relatório anterior inalterado e emissor local físico. |
| B13 | PASS | AB.test_B13_the_anti_shield_profile_pays_only_against_planetary_shields | A mesma frota destrói mais valor com o perfil contra 40 escudos planetários e 20 canhões, e menos contra 40 canhões ou contra uma frota igual. |
| B14 | PASS | CO.test_T07_T08_T09_interdiction_once_then_peace_and_return; CO.test_interdiction_disable_does_not_refund_committed_delay_and_reports_private | Comportamento real de sucessora, paz, resolução offline, desativação e retorno; atrasos experimentais não representam balanceamento final. |
| B15 | PASS | SB.test_44_dominion_without_countermeasures_leave_a_sealed_wreck_and_30_are_lost; [balance.md](../game-design/balance.md), seção 4.9 | 44 Dominion sem contramedidas derrotam a Stargrave; 35 são perdidas. Custos na seção citada. |
| B16 | PASS | SB.test_a_prepared_mixed_fleet_of_22_dominion_ends_it_in_four_battles_and_ten_are_lost; SG.test_destroyed_module_disables_next_salvo_and_weapon_energy_once | Com contenção, uma frota mista no valor de 22 Dominion termina em quatro batalhas; o módulo destruído perde a função na salva seguinte. |
| B17 | PASS | AB.test_B17_no_escort_takes_a_shot_for_a_stargrave | Com mira, os tiros vão à Stargrave e nenhum é desviado. Sem mira, nenhum tiro vai a ela, e as mesmas escoltas cobrem cascos comuns. |
| B18 | PASS | AS.test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once; AG.test_T22_T45_two_destinations_at_the_same_instant_move_one_core | Servidor morto e reiniciado: carga, recuperação e relatório uma vez. Pedidos simultâneos pagam uma vez. |

## Limites do fechamento e exclusões deliberadas

1. Os complementos direcionados acima fecharam as falhas e casos interrompidos do lote abrangente. Não houve um segundo `full` com saída zero; esse resultado não deve ser inventado. Não reexecutar casos aprovados sem mudanças relevantes somente para obter uma apresentação uniforme.
2. Presença militar, combate e custódia em espaço profundo não existem no jogo; T59 foi dispensado (WAIVED). Um núcleo selado retido em um transportador real é um estado de segurança com nova tentativa explícita de retorno físico, não um quarto destino final ou uma mecânica de extinção.
3. A exigência de planeta próprio limita a elegibilidade simultânea. Os testes comprovam exclusividade entre pedidos simultâneos, não adjudicação entre dois impérios elegíveis; T33 foi dispensado (WAIVED).
4. Queda do processo, perda da conexão no COMMIT, perda da resposta e downgrade com dados foram testados em 31/12/2026 em bancos sintéticos (T12, T15, T42, T48). Nenhuma reversão destrutiva ou reset de dados reais foi tentado.
5. Custos, volume de módulos, HP, energia, prazos, recuperação de materiais e coeficientes de combate continuam experimentais. O artefato de amostras registra expressamente `balanced: false`; nenhuma meta de taxa de vitória em produção foi inferida.
6. Capturas de tela, acessibilidade, revisão de código e fixtures de frontend são evidências separadas. Esta matriz técnica não declara privacidade no navegador ou aceitação visual para lançamento a partir dos testes de backend.
