# STARZ — Persistent Universe experiment

STARZ é um universo assíncrono compartilhado. Não possui
turnos, prazo final, objetivo obrigatório ou derrota final.

## Rodar e jogar com duas pessoas

Requisitos: Docker + Compose.

```bash
docker compose -f compose.persistent.yaml up -d --build --wait
```

Abra **http://localhost:8030/#/universe**. Crie uma conta (nome de 3–24 caracteres,
senha de pelo menos 12). Abra uma janela anônima, outro perfil ou outro navegador
para criar o segundo jogador. Duas abas do mesmo perfil compartilham o cookie e,
portanto, a mesma conta. Cada conta possui um império e um homeworld diferentes,
no mesmo universo procedural. Não há seleção global de save.

O banco usa **5545**, serviços `universe-app`/`universe-db`, projeto
`starz-persistent-universe` e volume exclusivo `starz-persistent-universe_universe-save`.
`down` preserva os saves;
**não use `down -v`**, a não ser para
[criar o universo de novo](#criar-o-universo-de-novo-do-zero). Reconstruir/reiniciar retoma contas, níveis, frotas e recursos.

## Abertura e desenvolvimento

O homeworld começa sem nenhuma instalação; nele, o primeiro nível de oito instalações não
custa recursos e leva 1/20 do tempo. Recursos são **locais**. Amplie energia e habitação antes de comprometer
trabalhadores e tripulações. O console Universo apresenta custos reais por nível;
Economia mostra fluxos nominais já modificados pela tecnologia. Energia/workforce
continuam reduzindo produção e throughput de pesquisa quando insuficientes.

Acolhimento populacional custa 40 voláteis + 4 componentes por pessoa (o custo de
voláteis é reduzido por Apoio populacional). Respeita a capacidade habitacional.
Não existe crescimento gratuito fora da engine. Construa Horizon para levantamentos,
Wayfarer para frete e Odyssey para expedições científicas com carga. As dez classes
convencionais são construíveis através dos desbloqueios; Stargrave continua um design
experimental, não um casco convencional.

- **Pesquisa:** um programa ativo por domínio (Civil, Militar e Fundamental), pago com estoques do planeta escolhido;
  trabalho compartilhado pelos laboratórios de suas colônias. Níveis persistidos
  separadamente da lista de primeiros desbloqueios.
- **Construção:** custo base × `1,6^nívelAtual`; duração base × `1,4^nívelAtual` /
  `(1 + engenharia de construção)`. Construções pendentes contam no preço do próximo nível.
- **Produção:** nível × `1,08^(nível−1)` × bônus tecnológico da atividade. Automação
  aumenta outputs do processamento sem aumentar os inputs; mineração aumenta extração;
  metalurgia/componentes multiplicam seu output específico. Não há produção gratuita
  quando faltam inputs. A força de trabalho e o consumo de energia crescem linearmente;
  a geração cresce mais 15% por nível.
- **Poço de voláteis:** pode ser construído sem trabalhadores livres; quando fica pronto, ocupa os dele.
  O último do planeta não pode ser demolido, mas mísseis e bombardeio ainda podem destruí-lo.
- **Pesquisa por nível:** custo base × `1,7^nívelAtual`; trabalho base × `1,55^nívelAtual`.
  Pré-requisitos possuem níveis explícitos e infraestrutura local. Preview explica custo,
  trabalho, ETA e modificadores atuais/próximos antes de pagar.
- **Capacidade:** 2 + Computação frotas simultâneas em trânsito; 1 + Astrofísica mundos
  possuídos ou em colonização. Slots não limitam frotas estacionadas.
- **Armazenamento:** 140.000 (brutos), 87.500 (processados) e 70.000 (combustíveis) por recurso,
  × 1,6 por nível de Armazém planetário e × 1,7 por nível de Armazenamento modular. A produção para
  no limite. O que chega acima do limite é mantido. Não há armazém imperial compartilhado.
- Limite técnico de segurança deste protótipo: **50 níveis** por linha/estrutura,
  100 naves selecionáveis por missão. Não há final obrigatório.

## Missões e interação humana

Selecione entidades reais no console Universo. As quantidades por classe são contagens
dessas entidades, não frotas fictícias. Uma frota pode conter várias naves com o mesmo
motor/combustível. A nave mais lenta define a duração; o custo de combustível soma
as naves. Navegação divide tempo por `(1 + bônus de velocidade)` e consumo por
`(1 + eficiência + bônus de transporte quando aplicável)`. O preview mostra ETA,
combustível e carga. As reservas de retorno são físicas e persistidas.
A frota volta ao planeta de onde partiu, não ao planeta selecionado, e entrega nele a
carga que trouxe. Se partiu do espaço aberto, volta para lá e não defende planeta algum,
salvo no sistema do planeta onde as naves foram feitas: ali volta a ele. Sem planeta seu
no sistema, a carga trazida é creditada ao planeta onde as naves foram feitas.

- **MOVE:** permanece no sistema de destino. Pode voltar usando a reserva; não pode
  dividir frota remota sem abastecimento.
- **SURVEY:** exploradora/científica revela geografia real e retorna.
- **COLONIZE:** exploradora/logística parte de mundo próprio selecionado; exige
  levantamento, viabilidade física, capacidade colonial, pessoas e pacote de recursos.
  A reivindicação e a chegada são serializadas entre jogadores. As naves ficam no planeta fundado: dele partem
  as próximas ordens, com o combustível dele, e a frota pode voltar à origem com a própria reserva.
- **TRANSPORT:** carrega recursos locais e entrega em planeta colonizado, inclusive
  de outro jogador. Capacidade vem dos hulls e de Logística. Retorno automático.
- **ESPIONAGE:** requer Inteligência 1, exploradora/científica e planeta de outro
  jogador. Inteligência + sensores confrontam contrainteligência; o relatório de
  estoques/distritos fica privado. O alvo só recebe aviso quando detecta a missão. Retorno automático.
- **EXPEDITION:** requer Ciência de expedições 1 e exploradora/científica com carga
  (Odyssey). Coleta mineral/voláteis limitada à capacidade da frota, com bônus científico,
  e só credita recursos ao retornar. Não usa loot aleatório nem artefatos.
  A Odyssey leva 30; uma Wayfarer na frota leva o resto da coleta.
- **ATTACK:** exige guerra declarada e alvo humano real. Paz/aliança aceita durante
  trânsito impede combate. Defendem naves prontas associadas ao planeta e suas defesas locais. Não existem formações ou posições táticas inventadas.

O combate atual usa unidades reais e até seis salvas simultâneas, com dano por classe,
escudos, blindagem, munição e HP persistente. Defendem apenas naves comprovadamente
locais e as estruturas do planeta alvo. Saque continua limitado ao estoque/carga e
é entregue no retorno; se a carga não leva 25% de cada estoque, todos são cortados na mesma proporção. [Planetary Defense 1.0](planetary-defense.md) documenta as
seis categorias, mísseis estratégicos, fórmulas, reparos e migração das baterias antigas.

O tiro da Stargrave segue de nave em nave: o dano que sobra quando ele destrói uma nave vai para a
próxima. Ele acaba na nave que não destrói, na última nave, ou no primeiro alvo quando este é uma
estrutura, outra Stargrave ou um subsistema mirado ([balanceamento 4.9](game-design/balance.md)).

Diplomacia permite declarar guerra, propor aliança/paz e aceitar a proposta da outra
parte. Nenhuma dessas operações pode agir como outro império. Um ato que muda a relação ou a
proposta aberta também vai para o diário do outro lado, com o nome de quem agiu; repetir o mesmo
ato não gera outra linha lá. Uma linha que volta sem que o outro lado tenha agido sobe para o topo
em vez de se somar, para um império não encher o diário do outro trocando de proposta.

O que mais o diário conta:

- Quem age lê o que fez. Um ato diplomático que não muda nada não gera linha.
- Um aliado lê que o seu aliado entrou em guerra, fez as pazes ou foi extinto: só os nomes.
- Quem estava em guerra com um império extinto lê que ele foi extinto e que a guerra acabou: só o nome.
- O dono de um projeto estelar lê cada fase concluída, o comissionamento e a perda da Stargrave.
- As linhas das operações de Stargrave e de núcleo dizem qual operação foi e em que lugar.
- Uma frota que retorna diz onde chegou e com quantas naves.

Registros e Relatórios › Diário mostram as mesmas 100 linhas mais recentes. Depois delas, o Diário mostra os
relatórios mais antigos que ainda estão guardados.

O alvo lê que um bombardeio estelar está em preparação e, se ele não acontece, lê o motivo. Na hora
em que venceria: a superioridade orbital foi perdida ou a Stargrave perdeu a capacidade de bombardear;
o que ela perdeu não é dito ao alvo. Antes da hora: o dono da Stargrave cancelou a ordem, ou os dois
aceitaram a paz. Nesses dois casos a unidade fica livre na hora, a energia gasta não volta e o dono
também lê o motivo. A preparação segue `STARZ_SPEED`.

O dono conserta uma Stargrave danificada ou incapacitada na órbita de um planeta seu. O planeta paga na
ordem, na medida do dano, e casco, escudo e subsistemas voltam inteiros só no fim. Uma batalha da unidade,
uma viagem ou o cancelamento encerra o conserto: nada é restaurado, e volta a parte do preço do tempo que
faltava. Só o dono lê isso no diário. Preço, prazo e medição em [Stargrave 4.6](game-design/stargrave.md).

O mercado usa escrow: a oferta retira recursos; aceitar paga a contraparte atomicamente; duas
entregas por timestamp têm taxa explícita de 10% e duração por distância. É um **contrato de
courier**, não uma nave visual do jogador. Cancelar oferta aberta devolve o depósito
no planeta de origem. Logística 1 é exigida para aceitar.

## Recuperar uma conta

Não há e-mail. Quem esquece a senha usa o código de recuperação; quem perdeu os dois pede ao
administrador.

- **Código:** a criação da conta responde com ele, uma vez. São sete grupos de quatro
  caracteres (128 bits), sem `0 O 1 I L 2 Z 5 S 8 B U`. Maiúsculas, espaços e hífens não
  importam ao digitar. O banco guarda só o SHA-256 dele.
- **`POST /api/auth/recover`** (`username`, `code`, `password`: a senha nova): troca a senha,
  encerra as sessões da conta, abre uma nova e responde com outro código; o usado deixa de
  valer. Nome errado e código errado têm a mesma resposta. Se o império foi extinto, a
  conta funda outro, como no login.
- **`POST /api/auth/recovery-code`** (`password`: a senha atual), com sessão: dá um código novo e
  anula o anterior. Contas criadas antes desta versão começam sem código e o pedem aqui.
  `has_recovery_code` em `GET /api/auth/me` diz se a conta tem um.
- **Administrador:** `python -m starz.admin reset-password <usuário>` no servidor
  ([com o Compose](../README.md#senha-perdida)). Gera uma senha temporária, encerra as sessões e
  anula o código. Para escolher a própria senha, o jogador entra com a temporária, pede um código
  novo e o usa na recuperação.

O limite de 15 tentativas por minuto por endereço é um só para registro, login, recuperação e
código novo.

## Proteção, extinção e planeta natal

Decisões do responsável de 30 e 31/12/2026. Os dois prazos estão em
`game_data/lifecycle/empire_lifecycle.yaml`. A proteção segue `STARZ_SPEED`: 7 dias a 1×,
cerca de 17 minutos a 600×. A extinção são dias reais.

- **Proteção de iniciante:** 7 dias desde a criação do império. Ninguém declara guerra
  contra um império protegido, nem lança contra ele ataque, míssil, ação de Stargrave
  ou conquista de custódia; a chegada da ordem verifica de novo. Espionagem e
  reconhecimento continuam permitidos. Uma declaração de guerra encerra de vez a proteção
  dos dois lados; propor aliança ou paz não a encerra. Se o servidor volta com uma
  velocidade menor, a proteção volta para o império novo que não esteve em guerra.
- **Extinção:** 365 dias sem acesso. Acesso é login, criação de conta ou requisição com
  sessão válida. O registro é gravado no máximo uma vez por hora e arredondado para
  cima, então a extinção pode atrasar até uma hora e não se adianta. Ela acontece na
  ordem do tempo com as chegadas: uma ordem que vence antes ou no mesmo instante vale.
  - Os planetas ficam livres e vazios. Naves, frotas, ordens, ofertas e diplomacia do
    império terminam, e ele sai da lista de jogadores.
  - Transportes, ataques e espionagem de outros impérios a caminho dele voltam com naves
    e carga. Mísseis se autodestroem. Uma Stargrave de outro império conclui a viagem
    sem combate. Um contrato de courier é desfeito: a outra parte recebe de volta, na
    data prevista, tudo o que entregou.
  - Núcleos, Stargraves e projetos seguem [D11-C](game-design/combat-custody-transfer.md). O núcleo de
    uma Stargrave que nunca se moveu vai para a órbita do antigo planeta natal.
  - A conta continua. O próximo login funda um império novo, sem nada construído e com nova
    proteção, e uma mensagem explica o que aconteceu até ser lida.
- **Planeta natal e colônias:** nenhuma ação de guerra muda o dono de um planeta.

## Sistemas com várias estrelas

Um sistema tem uma, duas ou três estrelas. As parcelas estão em
`game_data/star_systems/multiplicity.yaml`: 20% com duas e 5% com três. Os planetas giram em
torno de todas elas: a temperatura usa a soma das luminosidades e a radiação usa a maior
atividade. As órbitas crescem na proporção da luz das companheiras, então a temperatura é a que
a estrela principal daria sozinha. O mapa só mostra quantas estrelas há depois do levantamento.
Uma Stargrave só captura a estrela de um sistema de estrela única
([D08-D](game-design/combat-stellar-disposition.md)).

### Universo criado antes desta versão

A semente está no banco e os sistemas são gerados a cada leitura, então um universo existente
muda assim que o código novo sobe:

- cerca de um sistema em quatro ganha companheiras; a estrela que ele tinha continua a principal;
- nesses sistemas a radiação dos planetas fica igual ou maior, e um planeta viável, até o natal
  ou uma colônia, pode passar a hostil. Quem já mora nele continua;
- uma colonização já lançada funda a colônia mesmo assim;
- projetos estelares e estrelas já retiradas continuam. A estrela retirada é a principal, e as
  companheiras ficam no sistema, que segue fechado à colonização.

### Criar o universo de novo, do zero

> **ATENÇÃO: este comando apaga todas as contas, impérios, planetas e frotas do universo local,
> sem volta.** Ele remove o volume `starz-persistent-universe_universe-save`. Rode só no ambiente
> de teste e com a autorização do responsável.

```bash
docker compose -f compose.persistent.yaml down -v && docker compose -f compose.persistent.yaml up -d --build --wait
```

## Persistência e segurança

PostgreSQL é autoritativo. Cada requisição resolve a conta pelo cookie opaco revogável
(`HttpOnly`, `SameSite=Strict`, `Secure` sob HTTPS); apenas o hash do token fica no
banco. Senhas usam PBKDF2-HMAC-SHA256 com salt aleatório e 600.000 iterações.
Mutações exigem header `X-Starz-Request: 1` e validam Origin quando presente.
As rotas de conta que recebem senha ou código têm limitação local de tentativas e não repetem o
que foi digitado quando recusam um campo. Não há CORS liberado.
Referências de API: [hashlib](https://docs.python.org/3/library/hashlib.html),
[cookies Starlette](https://starlette.dev/responses/#set-cookie).

Migração Alembic adiciona contas, sessões, progresso e ordens sem apagar as tabelas
ou saves anteriores. Os níveis são do império; distritos/estoques são do planeta.
Todas as ações/ticks obtêm o mesmo advisory lock transacional do universo: impede
gasto duplo, ataque com snapshots divergentes e dupla aceitação de oferta. É uma
escolha de correção para a escala local, não arquitetura de MMO de alta concorrência.

Um heartbeat a cada 2 segundos resolve as ordens vencidas de todo o universo mesmo sem
navegador aberto. Indústria e pesquisa avançam no império que faz a requisição, no
alvo de um bombardeio pedido ou cancelado, no outro lado de um ato diplomático que muda algo e nos que
uma ordem vencida toca ou que têm transporte, ataque, espionagem, reconhecimento, míssil ou
Stargrave a caminho de um império extinto, até o instante da ordem ou da extinção. Para os outros, o heartbeat avança um império por vez, o
mais atrasado.
Uma troca de `STARZ_SPEED` ou de catálogo vale também para o tempo que um império ainda
não avançou, e para a energia que uma Stargrave ainda não recebeu, até a capacidade.
Se o servidor ficar desligado, o próximo tick/requisição reconcilia
os timestamps. Chegadas, pesquisa e construções são processadas em ordem temporal;
não se gera um tick por segundo offline. Reiniciar não reinicia o universo.

### Ordem que não pode ser resolvida

Uma ordem vencida que levanta um erro é posta de lado: seus efeitos são desfeitos por inteiro, as
outras ordens seguem e o servidor não tenta essa ordem de novo sozinho, nem depois de reiniciar. O
log recebe uma entrada com o id da ordem e o erro. Uma falha do banco, como conexão perdida, não põe
ordem de lado: a transação inteira volta e o próximo heartbeat repete tudo.

```bash
docker compose -f compose.persistent.yaml exec universe-app python -m starz.orders
docker compose -f compose.persistent.yaml exec universe-app python -m starz.orders repeat <id> [<id>...]
```

O primeiro comando lista as ordens, com império, vencimento e erro. O segundo as devolve ao próximo
heartbeat, com vencimento agora; se a causa continua, a ordem é posta de lado de novo.

Enquanto a ordem espera, fica preso o que ela usa:

- **Frota:** fica parada no destino e não aceita outra missão; a carga e os módulos continuam na
  ordem. O jogador pode chamá-la de volta, salvo em retorno, colonização ou transporte de núcleo.
- **Stargrave:** em viagem continua em trânsito; em bombardeio continua ocupada até o dono cancelar ou a
  guerra acabar; em conserto, até o dono cancelar ou mover a unidade, ou até uma batalha dela. Como o prazo
  já passou, nada volta ao estoque.
- **Núcleo, módulo em fabricação e fase:** continuam na etapa em que estavam.
- **Contrato e mísseis:** nada é entregue nem devolvido.
- **Sistema:** o destino de uma colonização ou de uma viagem de Stargrave posta de lado não aceita
  reserva da estrela.
- **Limite de colônias:** uma colonização posta de lado continua contando.

O jogador não recebe aviso. Um ataque posto de lado não disputa a órbita do alvo, e mísseis postos de
lado não aparecem como salva em trânsito. Se o império é extinto, suas ordens terminam com ele.

Um império que não pode ser avançado, por exemplo com um dado que o catálogo não conhece, gera um erro
no log e o heartbeat o deixa de fora até o servidor reiniciar. As ordens vencidas que o tocam são postas
de lado, e as requisições do jogador dele são recusadas até o dado ser corrigido.

#### Quando o alvo é extinto

- **Ordem posta de lado de um império que pode ser avançado:** termina na extinção, como as outras. A
  frota volta com a carga e a ordem sai da lista do administrador.
- **Império que não pode ser avançado, ou com uma ordem que não consegue voltar:** a extinção acontece, e
  as ordens dele contra o império extinto ficam com frota e carga. Cada uma é resolvida no vencimento, ou
  quando o administrador a repete: a frota volta à origem com a carga, os mísseis se autodestroem e a
  Stargrave conclui sem combate, mesmo que o planeta já tenha outro dono. Se o erro continua, a ordem é
  posta de lado. O jogador que já consegue jogar também pode chamar a frota de volta.
- **Ordem com alvo ilegível:** a extinção não mexe nela, e o log recebe uma entrada com o id da ordem.
- **Contrato:** a devolução para uma parte que não pode ser avançada vira uma ordem nova, posta de lado
  até o administrador a repetir. Um contrato ilegível fica como está, salvo se a ordem é do império
  extinto: aí termina com ele, sem devolução.

#### Extinção que falha

Se a própria extinção levanta um erro, seus efeitos são desfeitos por inteiro, o log recebe uma entrada
com o id do império e o servidor segue sem ela. Ele tenta de novo depois de reiniciar. Até lá o império
continua no universo. Se o jogador entra antes disso, ou usa uma sessão aberta, encontra o império
antigo, sem mensagem de extinção, e os 365 dias recomeçam. Uma falha do banco repete tudo no próximo heartbeat.

#### Voltar à versão anterior

**Com um conserto de Stargrave em curso**, qualquer versão sem essa regra encerra a ordem no vencimento sem
consertar, e a unidade fica ocupada para sempre. Com esta versão ainda no ar, liste os consertos:

```sql
SELECT id, empire_id, due_at FROM universe_order WHERE NOT resolved AND kind = 'stargrave_repair';
```

Espere o vencimento ou peça ao dono que cancele. Se a lista não fica vazia, pare o servidor e solte as unidades;
o preço não volta:

```sql
BEGIN;
UPDATE stellar_unit SET payload = payload || '{"active_order_id": null, "active_action": null}'
 WHERE payload->>'active_action' = 'repair';
UPDATE universe_order SET resolved = true WHERE NOT resolved AND kind = 'stargrave_repair';
COMMIT;
```

A regra do conserto não mudou o banco: para tirar só ela, isto basta e não há downgrade.

A versão anterior, da revisão `d11000000001`, não põe ordens de lado. Nela, um erro numa ordem vencida ou
numa extinção para o heartbeat e recusa as requisições de todos os jogadores; um império que não pode ser
avançado para o heartbeat. Por isso, com esta versão ainda no ar:

1. Procure no log, desde o começo, e corrija a causa de cada entrada:
   - `cannot become extinct`: uma extinção que falhou;
   - `cannot be brought forward`: um império com um dado que o catálogo não conhece;
   - `has a target that cannot be read`: uma ordem com alvo ilegível, mesmo que ainda não tenha vencido.
2. Procure os alvos ilegíveis que nenhuma extinção encontrou:

   ```sql
   SELECT id, kind, due_at, target FROM universe_order, LATERAL (VALUES
     (payload->>'target'), (payload->>'target_planet_id'), (payload#>>'{combat,target_stellar_id}'),
     (payload#>>'{deliveries,0,0}'), (payload#>>'{deliveries,1,0}')) AS t(target)
   WHERE NOT resolved AND NOT pg_input_is_valid(target, 'uuid');
   ```

   Troque cada um pelo id certo; um planeta de destino precisa ter dono. Um transporte sem alvo, ou marcado
   como resolvido, perde a carga. Outro defeito de uma ordem que ainda não venceu pode não aparecer em lugar nenhum.
3. Reinicie o servidor e espere pelo menos 2 segundos por império. Se o log recebe uma das entradas do passo 1,
   volte a ele.
4. Repita cada ordem posta de lado (`python -m starz.orders`). Corrija a que falhar de novo.
5. Espere o vencimento das ordens com a nota `extinct`, até a lista ficar vazia. Com um transporte destes, o
   heartbeat da versão anterior falha (`AttributeError`).

   ```sql
   SELECT id, due_at FROM universe_order WHERE NOT resolved AND payload ? 'extinct';
   ```

6. Veja de novo se a lista do passo 4 está vazia. Depois reverta o merge e pare o servidor.
7. Rode `alembic downgrade d11000000001` com os arquivos desta versão.
8. Suba a versão anterior.

Se uma estrela foi usada duas vezes, o downgrade deixa de fora a regra antiga de unicidade.

Os geradores, modelos, shaders e paleta aprovados permanecem os mesmos. Planet View
mantém Imagem/Gerado e fallback. O console também tem imagem de fallback.
Presença de naves depende das entidades reais; lua/estação UNKNOWN não aparecem.

## Validação

```bash
npm run typecheck
npm test
# Build do frontend dentro da imagem:
docker compose -f compose.persistent.yaml build
PERSISTENT_TEST_DATABASE_URL=postgresql+psycopg://universe:universe_local_only@localhost:5545/universe \
  .venv/bin/python -m unittest tests.test_persistent_universe -v
.venv/bin/python -m unittest tests.test_fleet_integration -q
.venv/bin/python scripts/persistent_smoke.py
git diff --check
```

Os testes SQL usam **schema único e descartável** no novo banco. O smoke HTTP cria
duas contas novas no servidor isolado, espera relógio real para dois níveis de
pesquisa e duas naves, despacha e espera chegada, negocia aliança e verifica
revogação/isolamento de sessão. O script desiste depois de 600 s: na velocidade padrão
esse tempo não basta, então inicie o servidor isolado com `STARZ_SPEED=600`. Ele não injeta
recursos. Não rode contra outro ambiente.

## Limitações deliberadas

Experimento local, não pronto para exposição pública. Sem e-mail (nem para
recuperar a senha), sessões por dispositivo na UI ou rate limiter distribuído.
Credenciais Compose são somente de desenvolvimento. Um universo por instalação;
sem chat, alianças multilaterais, ranking, guildas, mercado automático ou conquista
territorial. Reservas não se abastecem sozinhas. Recall e retorno são condicionados ao estado real e à reserva; colonização comprometida e retorno já iniciado não aceitam recall.

Não há NPC neste universo por padrão. Carriers usam alas
abstratas; não há strike craft independentes. Expedições são uma coleta simples,
sem gerador de eventos próprio. Balanceamento de longo prazo ainda é provisório.

## Linhas de pesquisa

Research 2.0 mantém os 32 IDs e acrescenta projetos de tier, capacidade por domínio e marcos de nível. A tabela abaixo registra bônus-base; o catálogo completo e as fórmulas atuais estão em [Research 2.0](research-2.md).


| Linha | Efeito por nível |
|---|---|
| Engenharia energética (`energy_engineering`) | energy: +0.08; energy_efficiency: +0.02 |
| Extração mineral (`extraction`) | mining: +0.08 |
| Automação industrial (`industrial_automation`) | processing: +0.06 |
| Manufatura avançada (`advanced_manufacturing`) | components: +0.06 |
| Computação de frotas (`computing`) | fleet_slots: +1 |
| Sensores de longo alcance (`sensor_array`) | sensors: +0.1 |
| Inteligência e espionagem (`intelligence`) | espionage: +0.15 |
| Contrainteligência (`counter_intelligence`) | counter_intelligence: +0.15 |
| Propulsão nuclear (`nuclear_propulsion`) | speed: +0.08 |
| Navegação interestelar (`navigation`) | speed: +0.04 |
| Sistemas de armas (`weapons`) | weapons: +0.08 |
| Escudos energéticos (`shields`) | shields: +0.25 |
| Blindagem estrutural (`armor`) | armor: +0.08 |
| Logística de carga (`logistics`) | cargo: +0.1 |
| Economia de combustível (`fuel_efficiency`) | fuel: +0.06 |
| Astrofísica colonial (`astrophysics`) | colonies: +1 |
| Infraestrutura automatizada (`infrastructure`) | workforce: +0.05 |
| Rede científica (`survey_network`) | research: +0.08 |
| Infraestrutura científica (`science_infrastructure`) | research: +0.08 |
| Engenharia orbital (`orbital_engineering`) | ship_speed: +0.05 |
| Arquitetura capital (`capital_architecture`) | defense: +0.06 |
| Operações embarcadas (`carrier_operations`) | carrier: +0.08 |
| Contenção estelar (`stellar_containment`) | energy: +0.06 |
| Carta interestelar (`diplomatic_charter`) | transport: +0.04 |
| Engenharia de construção (`construction_engineering`) | build_speed: +0.06 |
| Metalurgia (`metallurgy`) | alloy: +0.06 |
| Habitação planetária (`habitation`) | population: +0.1 |
| Doutrina naval (`naval_doctrine`) | weapons: +0.05 |
| Ciência de expedições (`expedition_science`) | expedition: +0.1 |
| Armazenamento modular (`storage`) | storage: +0.25 |
| Manutenção naval (`maintenance`) | fuel: +0.08 |
| Apoio populacional (`recruitment`) | recruitment: +0.08 |

## Resultado verificado nesta entrega

- Typecheck e build Docker passaram; serviços novos ficaram healthy.
- 221 testes React/Vitest e os testes Node de assets/visuais passaram. A última
  alteração de navegação também passou pelo typecheck e pelos testes focados.
- 13 testes anteriores de regras e frota passaram. Três testes Python novos cobrem
  conteúdo/segurança, efeitos reais e um fluxo SQL com dois impérios, pesquisa nível
  2, espionagem, frete, batalha/baixas, concorrência, escrow e segunda colônia.
- Migração em schema descartável e `alembic check`: sem diferenças pendentes.
- Verificação HTTP real: duas contas novas, isolamento de planeta, CSRF, produção
  contínua, dois níveis de Computação, frota de duas naves e chegada pelo relógio
  normal, aliança bilateral, logout/revogação e login retomando o mesmo planeta.
- Chromium com dois contextos independentes: console, pesquisa, Estaleiro e Planet
  View procedural em 1440×900; console mobile em 390×844, sem overflow horizontal.
  Nenhum erro de página. SwiftShader foi usado apenas para funcionamento visual.
- Capturas locais em `tmp/persistent-universe-qa/`: `player-1.png`, `player-2.png`,
  `research.png`, `shipyard.png`, `planet.png`, `mobile.png`, `browser.json`.
  Não são dados de produção nem benchmark de GPU. Aprovação artística continua humana.

Não houve auditoria de segurança de produção, teste de carga, balanceamento de
meses ou guerra manual completa pelo browser. Esses trabalhos continuam
necessários antes de qualquer exposição pública.

Operações, reconhecimento e relatórios privados evoluíram em [Fleet Combat & Intelligence 2.0](fleet-intelligence-2.md).
