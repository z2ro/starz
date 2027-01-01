# StarZ

StarZ é um jogo de estratégia espacial multiplayer em um universo persistente: contas
independentes, mundo compartilhado, economia por planeta, pesquisa por níveis, frotas,
combate, diplomacia e progresso offline. A interface é um command center com HUD global,
navegação por áreas e mapa estelar interativo.

[Regras, fórmulas, segurança, comandos e limitações](docs/persistent-universe.md).
Research 2.0: [catálogo, infraestrutura e migração](docs/research-2.md).
Pesquisa com planejamento e defesa planetária: [mecânicas](docs/planetary-defense.md).
Operações e inteligência: [Fleet Combat 2.0](docs/fleet-intelligence-2.md).
Regra de layout permanente: [fullscreen workspaces](docs/ux/fullscreen-workspaces.md).

## Rodar com Docker Compose

```bash
git clone https://github.com/z2ro/starz.git
cd starz
docker compose -f compose.persistent.yaml up -d --build --wait
```

Abra **http://localhost:8030/#/universe** e crie uma conta. Para dois jogadores, use
perfis de navegador separados. O Compose espera o healthcheck do PostgreSQL 17, aplica
`alembic upgrade head` e inicia a aplicação sem reload. `/health` verifica o banco.
Não inicie `compose.research.yaml`, `compose.defense.yaml` e `compose.warfare.yaml` em
paralelo; eles não são necessários para desenvolver ou jogar.

```bash
docker compose -f compose.persistent.yaml down                  # para containers; preserva o universo
docker compose -f compose.persistent.yaml restart universe-app  # preserva estado e seed
docker compose -f compose.persistent.yaml down -v               # APAGA o universo local, sem recuperação sem backup
```

Copie `.env.example` para `.env` para mudar a velocidade do universo (`STARZ_SPEED`) ou
mostrar o botão "Liberar tudo" (`STARZ_DEV_UNLOCK`). Não use as senhas do Compose fora do
ambiente local. `.env` não é commitado.

### Senha perdida

A criação da conta responde com um código de recuperação, uma vez. Com ele o jogador define outra senha
([como funciona](docs/persistent-universe.md#recuperar-uma-conta)). Para quem perdeu também o
código, o administrador gera uma senha temporária no servidor, com o universo rodando:

```bash
docker compose -f compose.persistent.yaml exec universe-app python -m starz.admin reset-password <usuário>
```

A senha aparece uma vez, só nesse terminal. O comando encerra as sessões da conta e anula o
código antigo; o império fica como está. Se o usuário não existe, ele avisa e sai com código 1.

## Executar app fora do Docker

Python 3.12+, Node 22 e PostgreSQL 17 acessível são necessários.

```bash
docker compose -f compose.persistent.yaml up -d --wait universe-db
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.lock
python -m pip install --no-deps -e '.[test]'
npm ci
npm run build
export DATABASE_URL='postgresql+psycopg://universe:universe_local_only@localhost:5545/universe'
alembic upgrade head
python -m starz
```

Abra `http://localhost:8000`. `DATABASE_URL` é a única variável obrigatória. O Python lê o
ambiente; não carrega `.env` automaticamente. `STARZ_UNIVERSE_SEED` só define a seed quando
o universo é criado; reinícios usam a seed persistida. Não rode a app local e o container
`universe-app` sobre o mesmo banco.

## Estrutura

- `starz/`: engine determinística, catálogo data-driven, persistência e API.
- `game_data/` e `persistent_data/`: conteúdo YAML validado; o segundo diretório é aplicado sobre o primeiro.
- `frontend/`: command center, fonte TypeScript e saída browser mínima.
- `docs/`: arquitetura, regras de design, data-driven e decisões.

## Regras da engine

Energia suficiente cobre 100% da produção. Workforce usa população menos tripulação;
população ociosa não é a oferta de trabalho. Cada receita consome seus inputs uma vez
e gera todos os outputs. O avanço offline integra a produção entre conclusões de
construção, pesquisa e chegada; esgotamento de insumos também delimita a produção.

`industrial_capacity` é a capacidade industrial nominal do processador; não é uma
fila nem altera durações. `construction_slots` limita obras simultâneas (1 por nível do
distrito civil); `shipyard_slots` limita naves em montagem (1 por estaleiro).
Pesquisa consome `remaining_work` à taxa científica efetiva, afetada por energia e
workforce. Seu ETA é recalculado; com cobertura zero fica pausada. Obras e montagem
de naves mantêm duração fixa após a validação inicial.
Pesquisa pausada e `remaining_work` persistem no PostgreSQL.

População, distritos, energia, construções e stocks são planetários. Recursos existem
fisicamente no mundo onde foram produzidos: não há transferência implícita entre
planetas. Shipyards debitam o estoque local e naves novas nascem no sistema do planeta de
construção. Pesquisa é global; naves e frotas são entidades imperiais. Viagens usam o
planeta explicitamente selecionado no sistema da frota ou, sem fonte local, apenas a
`fuel_reserve` já embarcada; não escolhem outro planeta automaticamente.

Conhecimento é persistente e específico por império. O homeworld começa mapeado;
abrir ou recentralizar Galaxy não materializa sistemas nem revela detalhes. `SURVEY`
revela o sistema na chegada. `COLONIZE` debita população e pacote colonial no início e o
PlanetState nasce na chegada. A Horizon, primeira corveta de exploração, mantém o ID
técnico estável `scout_hull`.

Arquétipos estelares/planetários e regimes de viagem continuam em YAML. PostgreSQL
armazena referências por ID, não cópias das definições. IDs persistidos removidos ou
combinações incompatíveis causam erro explícito na leitura.
Veja [política de snapshots e transações](docs/persistence.md).

## Verificação

```bash
python -m compileall -q starz scripts tests
python scripts/validate_game_data.py
npm run typecheck
npm run build
python scripts/check_frontend.py
npm test
npm run skills:check
node --test tests/local_qa.test.cjs
ruff check starz scripts tests  # opcional, quando Ruff estiver instalado
```

Os testes Python precisam de um PostgreSQL; sem estas duas variáveis, os testes de banco
são marcados skipped. `tests/test_stellar_custody.py` também usa o frontend compilado, o
`.venv` da pasta e o Chromium do Playwright.

```bash
npx playwright install --only-shell chromium
export TEST_DATABASE_URL='postgresql+psycopg://universe:universe_local_only@localhost:5545/universe'
export PERSISTENT_TEST_DATABASE_URL="$TEST_DATABASE_URL"
python -m unittest discover -s tests -v
```

A integração cria schemas temporários e remove somente esses schemas; o usuário do banco de
teste precisa de permissão CREATE SCHEMA. Nunca use banco de produção para testes.
`tests/test_api.py` cobre o contrato HTTP, a exigência de sessão e o header CSRF;
`tests/test_postgres.py` cobre o adaptador real, rollback, constraints, concorrência e
progresso offline.

O smoke HTTP cria duas contas em um servidor já iniciado e joga até a chegada de uma frota.
Suba um universo de teste com `STARZ_SPEED=600` para ele terminar em poucos minutos:

```bash
PERSISTENT_URL=http://localhost:8030 python scripts/persistent_smoke.py
```

O frontend publicado é gerado por Vite a partir de `frontend/src/main.tsx`; não edite
artefatos dentro de `frontend/dist` manualmente.
Veja [frontend.md](docs/frontend.md) para views, atualização e princípios visuais.
