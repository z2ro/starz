# Stargrave — contrato de design


**Atualização de execução STARZ 3.0 (08/11/2026):** consultar [implementação e evidências](../development/starz-3-implementation.md) e [aceitação técnica](../development/starz-3-acceptance.md). A descrição histórica abaixo distingue intenção de execução; operações orbitais, pesquisa, contramedidas e destinos agora possuem código/testes no escopo registrado, sem transformar parâmetros experimentais em balanceamento final.
## 1. Propósito e escopo

Consolidar a decisão do responsável e o [GDD §8–9 e §14](STARZ-GDD-v1.md), sem implementar captura estelar, projetos ou combate Stargrave. Sua existência visual não autoriza gameplay.

## 2. Comportamento implementado

`IMPLEMENTED`: design procedural `stargrave`, sem hull convencional no registro visual; pesquisa preliminar `stellar_containment` com bônus energético no catálogo persistente. Não há no universo persistente entidade de estrela capturada, construção multietapas, mobilidade estelar ou bombardeio Stargrave.

## 3. Decisões aprovadas

| Estado | Contrato |
|---|---|
| `APPROVED` | Stargrave é uma nave de guerra estelar móvel. |
| `APPROVED` | Contém exatamente uma estrela cativa. |
| `APPROVED` | É unidade militar excepcional de endgame, não um hull convencional. |
| `APPROVED` | Pode executar bombardeio orbital devastador. |
| `APPROVED` | É poderosa, mas não invulnerável. |
| `APPROVED` | Frotas convencionais e contramedidas especializadas devem conseguir derrotá-la. |
| `APPROVED` | Não concede vitória automática multiplayer. |
| `APPROVED` | Construção exige ciência, indústria, logística e engenharia estelar avançadas. |
| `APPROVED` | O modelo visual não comprova nem autoriza mecânicas. |

A aprovação desses requisitos não aprova custos, duração, dano, limites operacionais ou eficácia das contramedidas.

## 4. Mudanças propostas

`PROPOSED`: cinco fases — infraestrutura de captura, estabilização, montagem Dyson, integração móvel e comissionamento armado. O GDD sugere captura em sistema conhecido/controlado, sem colônias hostis, exclusão da estrela natal e evacuação ou suporte artificial a colônias próprias. Soberania sobre um planeta não comprova controle sobre sua estrela.

`PROPOSED`: núcleo de contenção, escudos estelares, arma principal, propulsão gravitacional e controle como subsistemas; capacidade energética compartilhada entre defesa, arma e movimento; reserva protegida e desligamento emergencial seguro. Casco, escudo, subsistemas, dano e energia foram aprovados depois (4.4).

`PROPOSED`: batalha orbital antes do bombardeio; preparação detectável e interrompível; dano a infraestrutura, defesas e produção sem apagar instantaneamente planeta, colônia ou conta. Recuperação de destroços e ataques ao núcleo após ruptura externa dependem de regras futuras. A preparação de 12–24 h é hipótese de balanceamento; as regras dela em jogo estão em 4.5.

`PROPOSED`: sistema que perde a estrela conserva identidades e coordenadas de planetas; transformação climática/energética gradual e habitats artificiais precisam de contratos próprios. Não alterar geração determinística atual para fingir captura.

## 4.1. Contramedidas da C3.0-D03

`APPROVED` como design: [C3.0-D03](combat-countermeasures.md) fixa funções de contenção, propulsão, armamentos, escudos e controle como subsistemas degradáveis; sua força está em 4.4. `containment_warfare` no Tier IV concede uma forma de ataque dirigido, mas não exclusividade de dano: frotas convencionais preparadas continuam aptas a derrotar Stargrave. Interdição não pode paralisar jogadores indefinidamente; escudos e blindagem não são ultrapassados apenas pela conclusão científica. A identidade da estrela cativa e a construção multietapas seguem sem implementação.

## 4.2. Aprovação operacional C3.0-D06-F/G (08/11/2026)

`APPROVED`: [C3.0-D06](combat-operational-closures.md) define captura de estrela em **sistema descoberto, desabitado e não natal**, com reserva exclusiva, bloqueio de colonização posterior à captura comprometida e **cinco fases**: captura, estabilização, montagem, integração e comissionamento. Módulos industriais precisam ser fabricados e transportados fisicamente. Uma Stargrave contém **uma única estrela cativa**, nunca é hull convencional e não concede vitória automática.

`APPROVED`: subsistemas Contenção, Propulsão, Armamentos, Escudos e Controle podem perder capacidades; destroços não movem nem atacam e preservam o vínculo com a estrela até resolução segura. Derrota não apaga planetas, IDs ou coordenadas nem explode automaticamente a estrela.

`APPROVED` como contrato técnico de design: [C3.0-D07](combat-technical-contracts.md) exige fonte estelar, projeto, unidade excepcional, unicidade transacional, máquina de estados e vínculos exclusivos. **Ainda não definido/implementado:** schema executável, fórmulas de dano, nomes finais de estados, destino físico da estrela, recuperação de destroços e efeitos no sistema. A meta de **uma Stargrave em obra ou operacional por império** é limite inicial sujeito a simulação, não hard cap final.

## 4.3. C3.0-D08 aprovada — núcleo selado e destino da estrela

`APPROVED` (08/11/2026): [C3.0-D08](combat-stellar-disposition.md) define confinamento passivo seguro após derrota, destroço desmilitarizado sem autodestruição por inatividade, custódia disputável e **três destinos mutuamente exclusivos**: reconstrução com a mesma estrela, repatriação **física** à origem, ou relíquia estelar selada não militar. Vencedor não recebe Stargrave pronta. Captura inicial fica limitada a sistema **descoberto, desabitado, não natal e de estrela única**; sistemas binários/múltiplos são excluídos da primeira versão. Repatriação não restaura recursos, prédios ou colônias, e nenhuma operação duplica identidade estelar.

`APPROVED` somente como metodologia: [matriz D08-F](combat-stellar-disposition.md) de três faixas numéricas; **nenhum multiplicador ou prazo final aprovado**, nenhuma simulação executada. `APPROVED` como design: [C3.0-D09](combat-stellar-custody.md) detalha claims, locks, compensações, logística, estados e T17–T32. `APPROVED` como design: [C3.0-D10](combat-custody-adjudication.md) define presença militar real, claims contestáveis, constraints de unicidade e critérios T33–T48, ainda não executados. `APPROVED` como design: [C3.0-D11](combat-custody-transfer.md) detalha transferência legítima de custódia e âncora física, com T49–T64 aprovados, não executados. O plano [D12](combat-implementation-plan.md) está `PROPOSED`; saves de desenvolvimento antigos não requerem compatibilidade, sem autorizar resets compartilhados. **`OPEN`:** direitos específicos de resgate, disputa, recuperação, reparo, limites, custos e schema; **não implementado**.

## 4.4. Força aprovada (31/12/2026)

`APPROVED` e `IMPLEMENTED`: o responsável escolheu o conjunto B, "fortaleza". Números, medição e contramedidas em [balanceamento 4.9](balance.md); valores executáveis em `STELLAR_RULES` ([combat_rules.py](../../starz/persistent/combat_rules.py)). A energia volta a 1 por segundo a 1× e segue `STARZ_SPEED`. Uma carga completa paga uma batalha inteira, um bombardeio e uma viagem de até 34 sistemas acima do piso de contenção.

`APPROVED` e `IMPLEMENTED` (31/12/2026): o dano que sobra quando um tiro da Stargrave destrói uma nave segue para a próxima nave, nunca para estruturas. Regra completa, medição e o que resta em [balanceamento 4.9](balance.md); no código, `plans()` em [combat.py](../../starz/persistent/combat.py) e `STELLAR_SHOT_PASSES`.

## 4.5. Preparação do bombardeio (31/12/2026)

`APPROVED` e `IMPLEMENTED`, em [stargrave.py](../../starz/persistent/stargrave.py):

- Dura 18 h a 1× (`BOMBARD_PREPARATION`) e segue `STARZ_SPEED`. Uma preparação em curso mantém o prazo recebido. As janelas de custódia continuam em tempo real.
- O dono pode cancelá-la até o prazo. O que vence nesse instante acontece antes do cancelamento.
- A paz entre os dois impérios a encerra na hora. Viagens e ataques em curso continuam.
- Nos dois casos a unidade fica livre, a energia gasta não volta e os dois lados leem o motivo no diário.

## 4.6. Conserto (01/01/2027)

`APPROVED` e `IMPLEMENTED`, em [stargrave.py](../../starz/persistent/stargrave.py). Antes disto, nada consertava uma unidade que não fosse destroço: uma Stargrave com armamentos em 0 nunca mais atacava.

- **Quem e onde:** o dono ordena "Consertar" para uma Stargrave não destruída, também incapacitada, parada na órbita de um planeta seu. Cada unidade tem um conserto por vez.
- **Medida do dano:** a média de três partes iguais: o que falta do casco, o que falta do escudo e a média do que falta nos cinco subsistemas. Armamentos em 0, com o resto inteiro, são 1/15 do dano total.
- **Preço:** até metade do preço dos cinco módulos (437.500 de liga refinada e 275.000 de componentes), nessa medida, arredondado para cima. É pago na ordem, do estoque do planeta em órbita.
- **Tempo:** até o de uma fase da construção (72 h a 1×), na mesma medida. Segue `STARZ_SPEED`; um conserto em curso mantém o prazo recebido.
- **Efeito:** casco, escudo e os cinco subsistemas voltam inteiros, só no fim. Uma unidade incapacitada não ganha energia pelo tempo do conserto.
- **Durante:** a unidade não ataca nem prepara bombardeio. Ela se defende como sempre.
- **Fim antes da hora:** uma batalha em que a unidade participa, uma viagem ou o cancelamento pelo dono. Nada é restaurado, e volta ao mesmo planeta a parte do preço do tempo que faltava. Numa batalha isso acontece antes do primeiro tiro, então o que voltou pode ser saqueado.
- **No mesmo instante:** um conserto que vence na hora exata de um ataque já terminou, e a batalha encontra a unidade inteira.
- **Extinção do dono:** a unidade vira destroço e nada é devolvido. Um núcleo selado segue só as regras de custódia.
- **Diário:** só o dono lê que o conserto começou, terminou ou foi interrompido.

Medição: `python scripts/balance/stargrave.py`. Com uma batalha por hora, todos os números das frotas medidas são os de antes da regra. O dano de uma frota de até 3 Dominion, conforme a frota, pode ser consertado entre duas batalhas: cabe na hora o de 1 Dominion em naves mistas, o de 2 só com Dominion e o de 3 em naves até o tier III.

Com pausa para o conserto inteiro, cada batalha encontra a Stargrave como nova. O que cada uma custa, em Dominion:

| Frota que ataca | 10 | 20 | 40 | 60 | 100 | 150 |
|---|---|---|---|---|---|---|
| Só Dominion: frota perde | 6,0 | 6,0 | 6,0 | 6,0 | 6,0 | 6,0 |
| Conserto (horas) | 2,9 (11) | 6,7 (24) | 7,6 (28) | 8,6 (31) | 10,6 (38) | 13,0 (47) |
| Mista com contramedidas: frota perde | 6,2 | 6,2 | 5,9 | 3,9 | 2,9 | 1,9 |
| Conserto (horas) | 2,5 (9) | 5,5 (20) | 8,1 (29) | 8,8 (32) | 10,4 (37) | 12,3 (44) |

## 5. Dependências

[Pesquisa](research.md): separar ciência estelar e comissionamento militar. [Economia](economy.md): indústria/logística estelar. [Naves](ships.md): escoltas e contrajogo convencional. [Defesas](defenses.md) e [combate](combat.md): interação com módulos e bombardeio. [Balanceamento](balance.md): validar custo de oportunidade, vulnerabilidades e recuperação.

## 6. Regras e contratos relevantes

`IMPLEMENTED`: `stellar_containment` ainda depende de `carrier_operations: 3`; sua conclusão não captura uma estrela nem cria uma unidade. `future_unlocks` não é endpoint de construção. Não cadastrar Stargrave como combustível/propulsão convencional ou usar um design visual como entidade persistente.

`PROPOSED`: `StellarProjectDefinition` e `StargraveState` são nomes conceituais do GDD §12, não classes/tabelas existentes. Captura, vínculo único estrela–unidade, etapas, estabilidade, mobilidade, propriedade e perda exigirão contratos persistentes e migrações explicitamente autorizados. Reconciliar etapas offline com idempotência é requisito de uma futura implementação, não funcionalidade comprovada agora.

## 7. Considerações de balanceamento

`PROPOSED`: equivalência industrial de 30–50 Dominion, primeira unidade em 8–12 semanas e uma Stargrave operacional por império são hipóteses, não regras aprovadas. Frotas preparadas e contramedidas precisam vencer em cenários reproduzíveis; forças fracas isoladas podem perder. Escoltas, abastecimento e custo de reposição devem importar sem tornar aquisição vitória inevitável.

## 8. Questões abertas

`OPEN`: elegibilidade e soberania estelar, evacuação, custos, durações, estabilidade, alcance/velocidade, recuperação, limites por império e ciclo de substituição. Quais perdas são reversíveis? Quais contramedidas são acessíveis antes da primeira unidade? Qual janela respeita jogadores offline? Não há valores finais a preencher nesta documentação.

## 9. Fontes

- Contrato explicitamente aprovado pelo responsável nesta tarefa; [GDD §8–14](STARZ-GDD-v1.md).
- [Referência visual Stargrave-class](../design/imperial-command-v2/frotas/STARGRAVE-CLASS.md), [registro visual](../../frontend/src/visual/ShipDesignRegistry.ts).
- [Pesquisa persistente](../../persistent_data/technologies/levels.yaml).
