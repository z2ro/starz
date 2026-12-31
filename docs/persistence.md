# Persistência relacional

## Fluxo transacional

`PersistentStore.transaction` usa `Session.begin()` e um advisory lock transacional do
universo. Apenas depois de obter o lock lê stocks, planeta, jobs, pesquisa, naves e frotas.
Converte para GameState, resolve o que venceu até `now`, executa a ação e grava os
resultados antes do commit. Uma exceção em
qualquer ponto causa rollback, inclusive quando houve débito no objeto de domínio.
GET state e preview também avançam lazy dentro de transação, só o império que pede; o preview de um bombardeio avança também o alvo.
O [heartbeat](persistent-universe.md) cobre os que ninguém lê.

READ COMMITTED é suficiente porque as operações dos impérios respeitam esse lock.
Não há proteção apenas em memória ou SERIALIZABLE. As consultas
posteriores ao lock veem o commit da requisição anterior. O relógio real é lido após
esperar o lock, evitando timestamps anteriores ao estado recém-carregado.

Essa estratégia segue o contrato de [advisory locks do PostgreSQL](https://www.postgresql.org/docs/17/explicit-locking.html)
e o escopo de [transações SQLAlchemy](https://docs.sqlalchemy.org/en/20/core/connections.html).

## Modelo

| Tabela | Estado persistido |
| --- | --- |
| universe | UUID, seed, nome único, criação |
| star_system | UUID, universo, coordenadas únicas; só sistemas com homeworld, colônia ou estrela reservada |
| empire | UUID, universo, sistema inicial, home_planet_id, nome do comandante, last_updated |
| planet_state | UUID, owner opcional, sistema, planet_index e população mutável |
| planet_stock | PK planet/resource_id, amount finito não negativo |
| planet_district | PK planet/district_id, nível não negativo |
| construction_job | UUID, planeta, content ID, início e conclusão |
| research_state | PK empire, active ID, remaining_work, ETA, atualização |
| completed_technology | PK empire/technology_id, instante de conclusão |
| ship | UUID, owner, IDs de conteúdo, massa/crew snapshot, ready_at/criação |
| fleet | UUID, owner, origem/posição, destino, missão e alvo planetário colonial opcional |
| fleet_ship | associação, ship_id único; FKs compostas garantem mesmo owner |
| system_knowledge | coordenada mapeada, nível SURVEYED e instante por império |
| notice | UUID, owner, sequência única, mensagem e criação |

`star_system` e `planet_state` são 1:N; `empire` e `planet_state` também são 1:N.
`planet_index` é a identidade procedural estável atual e é único dentro do sistema.
O homeworld é escolhido por `empire.home_planet_id`; a persistência verifica que ele
pertence ao próprio império e ao seu sistema inicial. Um PlanetState sem owner é
permitido no schema para futuros corpos não ocupados, mas não é criado hoje.

Nenhuma definição YAML é armazenada como JSONB. Population e stocks estão no
planeta; pesquisa continua global ao império. A migration de economia move o antigo
`empire_stock` integralmente para o homeworld, sem copiar valores para colônias.
O downgrade soma os stocks planetários por império de forma determinística.
Visitar B ou C não duplica a física procedural. Um sistema remoto e seu PlanetState
só são materializados quando uma missão colonial chega.

Conhecimento usa chave primária `(empire_id, system_x, system_y)`. Ausência significa
`UNKNOWN`; uma linha significa `SURVEYED`. Não há snapshot físico nessa tabela: estrela
e planeta continuam derivados deterministicamente da seed e do catálogo. A migration
marca o homeworld de impérios existentes como mapeado e preenche missões antigas com
`MOVE`.

## Criação do universo e migrations

`alembic upgrade head` roda antes do servidor no container. Não se usa create_all.
Downgrade remove tabelas na ordem inversa das FKs. O primeiro acesso cria o universo
`Persistent Universe` com a seed de `STARZ_UNIVERSE_SEED`; reinício não reseta seed.
O cadastro cria, em uma transação, conta, sessão, império, homeworld de índice 0 em um
sistema viável, `home_planet_id`, stocks, distritos e a primeira pesquisa concluída.
As referências de conteúdo de um império são validadas quando ele é carregado.

Compose espera `service_healthy` no banco, conforme a
[documentação de inicialização do Compose](https://docs.docker.com/compose/how-tos/startup-order/).
O volume nomeado sobrevive a `down`; `down -v` é reset destrutivo explícito do dev.

## Política de snapshots

Massa e crew da nave são snapshots; IDs de casco, motor e combustível permanecem.
Alterar balanceamento de motor/combustível/modo afeta previews e ordens futuras.
Viagens em andamento mantêm arrival_at/fuel_cost contratados; obras e ready_at também
permanecem fixos. Pesquisa mantém remaining_work, mas taxa efetiva usa infraestrutura
e cobertura atuais. IDs removidos ou incompatíveis falham em vez de substituir conteúdo.

Timestamps SQL são TIMESTAMPTZ, convertidos por datetime com timezone UTC. Epoch float
continua no domínio. PostgreSQL tem precisão de microssegundos; comparações numéricas
de produção fracionária consideram a precisão de ponto flutuante. Novos testes usam
relógio explícito e não dependem de sleeps para a simulação.

## Limites deliberados

Persistimos o movimento atual, não histórico de missões; notices não são event sourcing.
O mapper cobre as operações atuais: não há remoção/transferência de naves ou distritos.
Qualquer operação futura desse tipo deve acrescentar seu mapeamento e testes.

Fuel é um stock planetário como qualquer outro. Population, districts e construction
jobs também são por planeta; research permanece global. A UI seleciona um planeta pertencente ao império; ownership é
validado antes de carregar ou persistir. Uma fleet colonial em trânsito funciona como
reserva persistente, protegida pelo lock do universo durante a ordem e a chegada.
Cada PlanetState possui `last_updated`: trocar de mundo não descarta produção nem uma
obra pendente. Eventos globais continuam usando `Empire.last_updated` e o homeworld.

Produção e processamento usam somente o `stocks` do planeta ativo. Em uma ordem de
frota, o `planet_id` da ação é a fonte econômica atual e precisa estar no mesmo
sistema da fleet; nenhum planeta irmão é escolhido automaticamente. A partida de um
planeta próprio carrega combustível para ida e volta. Uma frota remota sem fonte
planetária local usa somente sua `fuel_reserve`. Ships persistem
`origin_planet_id` e coordenadas de criação como histórico para crew e a primeira
posição física, não como fonte econômica futura.

Em `COLONIZE`, o mesmo `planet_id` financia população, recursos e combustível da
missão, e é persistido como `colonization_origin_planet_id`. Sem esse campo, a API
usa o homeworld; `MOVE` e `SURVEY` podem usar a reserva quando não houver planeta
local aplicável.
