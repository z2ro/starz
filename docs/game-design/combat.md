# Combate, missões e PvP


**Atualização de execução STARZ 3.0 (08/11/2026):** consultar [implementação e evidências](../development/starz-3-implementation.md) e [aceitação técnica](../development/starz-3-acceptance.md). A descrição histórica abaixo distingue intenção de execução; operações orbitais, pesquisa, contramedidas e destinos agora possuem código/testes no escopo registrado, sem transformar parâmetros experimentais em balanceamento final.
## 1. Propósito e escopo

Descrever a resolução autoritativa atual e distinguir propostas de guerra planetária/estelar do [GDD §6–9 e §11](STARZ-GDD-v1.md). Não alterar coeficientes nem implementar combate tático 3D.

## 2. Comportamento implementado

`IMPLEMENTED`: missões persistentes, guerra bilateral, inteligência autorizada, combate com até seis salvos simultâneos, perdas reais, saque limitado e relatórios privados aos participantes. A chegada é resolvida por timestamp, inclusive offline.

Atacantes são naves reais da frota; defensores são naves vinculadas ao planeta-alvo e suas estruturas locais. Estar no mesmo sistema não basta para defender todos os planetas. Alvos são escolhidos deterministicamente por modificador contra classe, HP e ID, com distribuição prevista para evitar concentrar dano desnecessário em alvos já condenados.

## 3. Decisões aprovadas

`APPROVED`: preservar multiplayer persistente, servidor autoritativo e isolamento de propriedade. Stargrave deve ser poderosa, mas derrotável; pode bombardear devastadoramente, sem conceder vitória automática. Isso ainda não define algoritmo de combate para seus subsistemas.

## 4. Mudanças propostas

`PROPOSED`: sinergias específicas de classes; subsistemas da Stargrave; batalha orbital seguida de preparação de bombardeio, interrupção e contramedidas. GDD sugere criar janelas de reação/offline; elas não são presumidas existentes. A proteção de iniciante, a extinção e o planeta natal estão `IMPLEMENTED` em [Proteção, extinção e planeta natal](../persistent-universe.md#proteção-extinção-e-planeta-natal). A hipótese de 12–24 h não é regra atual.

## 4.1. Combat 3.0 — continuação documental

`PROPOSED`: [Doutrinas, formações e resolução de combate](combat-doctrines.md) define a próxima fase de desenho funcional, dependente das descobertas `APPROVED` em [Research 3.0 — R3.0-D01](research-3.md) e dos contratos `PROPOSED` em [R3.0-D02](research-operational.md). Nenhuma doutrina, escolta funcional, guerra eletrônica ou ataque a subsistema proposto foi implementado por este registro.

## 4.2. Autoridade de Combat 3.0 (08/11/2026)

`APPROVED`: [C3.0-D01 — escolta e formações](combat-formations.md) registra as sete decisões explícitas sobre proteção automática, redirecionamento real para HP/escudo da escolta, Vanguard/Sentinel/Aegis, limite inicial de um disparo redirecionado por escolta/salva sujeito a balanceamento, três doutrinas (Equilibrada, Interceptação, Ruptura), guarnição planetária e compatibilidade com salvas simultâneas.

`APPROVED` como design: [C3.0-D02 — seleção de alvos](combat-targeting.md) fixa prioridade por classe, despacho, sigilo e desempates; **não implementado**. `IMPLEMENTED` continua sendo o resolvedor descrito na seção 2; não presumir proteção funcional a partir de `role`/nome da nave.

## 4.3. Contramedidas, aquisição e subsistemas (`APPROVED` como design)

A [C3.0-D03](combat-countermeasures.md) define como design aprovado guerra eletrônica contestável, perfil antiescudo com trade-off, interdição regional e ataque especializado contra subsistemas de Stargrave, sem modificar o combate naval, interceptador estratégico ou dano atual. `C3.0-D02` e `C3.0-D03` foram aprovadas como design; valores e detalhes operacionais seguem `OPEN`; o contrato de escolta `C3.0-D01` é `APPROVED` **apenas como design**.

## 4.4. Integração futura (`APPROVED` como arquitetura)

A [C3.0-D05](combat-integration.md) reúne conflitos de seleção/dano, configuração de doutrina na ordem `ATTACK`, guerra eletrônica sem emissor definido, guarnição, interdição offline e ausência de entidade Stargrave executável. Trata de **design técnico**, não de implementação; C3.0-D02/D03 estão `APPROVED` como design, C3.0-D04 como plano e C3.0-D05 como arquitetura, sem execução; [registro consolidado](combat-3-decisions.md).

## 4.5. Fechamento operacional D06 e contratos D07

`APPROVED`: [C3.0-D06](combat-operational-closures.md) escolheu Odyssey para EW, `orbital_platform` em modo interdição (sem disparos), gatilho único na chegada por sucessora, perfil antiescudo por `ATTACK` e construção/derrota Stargrave com estado próprio. O gate `science_infrastructure:2` de Fundamental V também foi aprovado. **Nenhuma dessas regras está implementada.** Percentuais e multiplicadores continuam parâmetros de simulação.

`APPROVED` como contrato de design técnico: [C3.0-D07](combat-technical-contracts.md) estabelece payload versionado, sucessão idempotente de ordens, exclusividade de estrela e 16 cenários de QA, **não executados**. Schema final e implementação continuam pendentes.

## 4.6. Destino após derrota — D08 e D09

`APPROVED`: [C3.0-D08](combat-stellar-disposition.md) define núcleo selado sem autodestruição, custódia contestável e reconstrução/repatriação/descomissionamento como destinos mutuamente exclusivos, com elegibilidade inicial de estrela única. A matriz D08-F é **experimental, sem valores finais**. `APPROVED` como design: [C3.0-D09](combat-stellar-custody.md) detalha contratos de claims, disputa, fluxo material, concorrência e critérios técnicos T17–T32, **não executados**. `APPROVED` como design: [C3.0-D10](combat-custody-adjudication.md) refina controle militar e adjudicação de claims, com T33–T48 não executados. `APPROVED` como design: [C3.0-D11](combat-custody-transfer.md) especifica transferências legítimas e âncoras físicas; T49–T64 aprovados, não executados. [D12](combat-implementation-plan.md) está `PROPOSED` como schema limpo e plano P0–P6, dispensando suporte a saves descartáveis antigos de desenvolvimento. **Não implementado**.

## 5. Dependências

[Naves](ships.md) fornecem perfis; [pesquisa](research.md), modificadores; [defesas](defenses.md), proteção/munição; [economia](economy.md), custos e carga; [Stargrave](stargrave.md), contratos futuros. Inteligência tem qualidade e validade próprias, não equivale a acesso ao estado privado de outro império.

## 6. Regras e contratos atuais

`IMPLEMENTED`: dano naval parte de `(weapon_damage + carrier_capacity × 5 × (1 + carrier_bonus)) × (1 + weapons_bonus)`; modificadores de classe influenciam o ataque. Dano defensivo inclui `weapons`, `defense` e cobertura. Absorção passa pelo escudo planetário, escudo da unidade e casco com redução por armadura. Planos dos dois lados são calculados antes das perdas do salvo, permitindo disparo simultâneo.

Durabilidade de casco e perdas persistem; escudos de naves são preparados para o confronto, enquanto carga planetária é consumida e regenerada pela simulação. Vitória atacante exige sobreviventes e eliminação dos defensores; encerrar seis salvos não garante vitória. Saque exige vitória e respeita até 25% de cada estoque e a carga dos sobreviventes; a entrega ao atacante ocorre no retorno. Não há captura automática de colônia por `ATTACK`.

Missões: `MOVE`, `REINFORCE`, `SURVEY`, `COLONIZE`, `TRANSPORT`, `ATTACK`, `ESPIONAGE`, `RECON`, `EXPEDITION`. A operação avançada fica no payload da `UniverseOrder` e na projeção `fleet.operation`; não confundir com o enum histórico limitado de `fleet.mission`. Dispatch valida naves únicas, localidade, disponibilidade, combustível, slots e elegibilidade da missão; retorno/recall usam reserva real. `REINFORCE` exige planeta próprio.

Ataque exige guerra e propriedade adversária; a chegada revalida relações diplomáticas. Missões usam `(x,y)` autoritativos, nunca distância visual de mapa ou órbita. Ordens guardam `due_at` e resolução persistente. Transações serializadas por lock do universo impedem gasto/resultado duplicado; não atribuir ao frontend a resolução militar.

Mísseis estratégicos: munição real, bateria operacional, alcance `12 × (1 + sensors)` e viagem `max(30, ceil(distância × 45 / (1 + speed)))` segundos. Interceptação consome munição. Cada míssil não interceptado aplica `100 × (1 + weapons)` antes das proteções; dano excedente pode destruir níveis de instalações, exceto `civil_district`, conforme a resolução. Esse ataque já existe; não é bombardeio Stargrave.

Relatórios de batalha registram participantes, planeta, composição antes/depois, perdas, salvos, dano, absorção, munição, modificadores tecnológicos e saque. Relatórios de inteligência distinguem confirmado, estimado, desconhecido e desatualizado; expiram segundo qualidade. Não consultar estado privado alheio para preencher lacunas. Não há ataque humano conjunto multilateral implementado apenas porque existem alianças.

## 7. Considerações de balanceamento

`PROPOSED`: simular forças equivalentes por custo, tecnologia, munição e logística, incluindo retirada possível, recuperação e efeito de offline. Perdas econômicas no relatório não são reembolso. Não interpretar resultado determinístico como prova de equilíbrio.

## 8. Questões abertas

`OPEN`: modelos de targeting e absorção para subsistemas estelares; possibilidade de intervenção aliada; regras de interrupção e recuperação de destroços; limites de bombardeio. Não introduzir esses mecanismos por analogia com mísseis.

## 9. Fontes

- [GDD §6–11](STARZ-GDD-v1.md), [combate autoritativo](../../starz/persistent/combat.py).
- [Operações, PvP e mísseis](../../starz/persistent/service.py), [inteligência](../../starz/persistent/intelligence.py).
- [Persistência de ordens](../../starz/db/models.py), [viagem](../../starz/travel.py).
- [Combate e inteligência 2.0](../fleet-intelligence-2.md), [defesas](../planetary-defense.md).
