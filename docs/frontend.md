# Frontend

O shell exibe um seletor dos mundos do império. A troca recarrega o
contexto planetário autorizado; stocks são locais ao planeta selecionado e pesquisa
continua global. Em Galaxy,
sistemas `SURVEYED` listam seus planetas, viabilidade e ownership. Selecionar um alvo
viável e as naves produz a ordem `COLONIZE` explícita.

## Estrutura da experiência

StarZ usa uma SPA pequena em React + TypeScript. O shell persistente contém HUD global,
navegação lateral e conteúdo principal. Rotas hash mantêm
a view no refresh:

- `#/universe`: planeta, situação e ordens;
- `#/development`: instalações, ampliação e população;
- `#/overview`: colônias e resumo do império;
- `#/planet`: propriedades físicas, distritos, construção e órbita;
- `#/economy`: stocks locais, flows e capacities separados;
- `#/defenses`: prontidão, construção, guarnição e relatórios;
- `#/research`: três domínios, requisitos, status, trabalho restante, ETA e unlocks;
- `#/shipyard`: slots, escolha de casco/motor/combustível e montagens;
- `#/fleets`: posição, composição, missão, ETA e planejamento;
- `#/relations`: diplomacia, mercado e registros;
- `#/stellar`: projetos estelares;
- `#/galaxy`: conhecimento da vizinhança, recentralização e atalho para planejar missões.

O Planet View é um command center de três regiões: hero espacial central, overlays de
operação sobre o canvas e inspector contextual à direita. A infraestrutura planetária
continua abaixo do hero; o planeta e a estrela são os elementos visuais dominantes.
O modo visual principal usa o artwork local `frontend/assets/planet-command-hero.png`
como hero image-first; o estado do planeta, overlays e ações continuam sendo renderizados
a partir da API. O renderer Three.js permanece disponível para evolução visual futura e
pode ser ativado com `?planet_visual=3d`, sem alterar a autoridade ou os contratos de
gameplay.
O artwork é resolvido por `frontend/src/visual/PlanetArtworkRegistry.ts`; o registry
retorna `temperate_default` nesta versão e está preparado para perfis temperate, arid,
frozen, volcanic, oceanic e barren. O HERO ART V1 é uma composição fixa de PNG: em uma
versão futura, background, planet, station e ships poderão ser layers condicionais ao
estado real, sem criar uma simulação 2.5D neste slice. O PNG atual tem 2.566.498 bytes;
nenhuma ferramenta local de conversão WebP foi encontrada, portanto o asset não foi
duplicado em WebP.
O `PlanetRenderer` Three.js é somente a camada de apresentação. A cena recebe um
`PlanetVisualState` pronto do wrapper React; não chama API e não decide regras do jogo. A
superfície é uma CanvasTexture equiretangular determinística, baseada em
`system + coordinates + planet_index`; água altera a proporção oceânica e temperatura
altera a paleta. Atmosfera, iluminação estelar, districts agregados, luzes noturnas
sutis e fleets `ARRIVED` são representados por primitives; o estaleiro orbital é a mesma
estação em voxels da cena de Instalações (`universe/VoxelBuilding.ts`), que também
aparece em Visão geral e no modo procedural de Planeta (`space-scene-live/`). A
superfície usa FBM/value noise determinístico em CanvasTexture 1024×512; a textura de
relevo é apenas um bump map leve. A atmosfera usa um shader Fresnel simples, as luzes
noturnas usam um shader de pontos limitado ao hemisfério escuro e o fundo usa três
camadas de estrelas mais uma nebulosa discreta. Não há terrain simulation, física
orbital ou autoridade de gameplay no renderer.

O pipeline visual também possui `frontend/src/visual/AssetRegistry.ts`: o modelo local
`horizon.glb` é carregado pelo `GLTFLoader`, cacheado como cena-fonte e clonado por instância. A ausência ou falha
de um arquivo mantém o fallback procedural; a limpeza da cena não libera recursos
compartilhados do cache. Os caminhos esperados e a política de licenciamento estão em
`frontend/assets/models/README.md`. Nenhum asset externo é baixado automaticamente.
O parser de cores da textura escreve bytes sRGB diretamente, enquanto o renderer usa
`SRGBColorSpace` e ACES tone mapping. Superfície, bump, costa, atmosfera e night lights
usam a mesma amostragem determinística; posição da estrela é a fonte única da luz,
atmosfera e composição. As naves continuam fallback procedural até que modelos
originais ou compatíveis sejam adicionados. Os modelos atuais são gerados pelos scripts
determinísticos em `tools/blender/`, com materiais Principled embutidos; a convenção de
autoria é Blender Z-up e `+Z` como forward. A validação `tests/asset_files.test.cjs`
confirma cabeçalho GLB, meshes, bounds finitas e carregamento real pelo GLTFLoader.
O registry aplica apenas uma escala visual relativa pequena para encaixar as dimensões
de authoring no hero; o renderer só usa o GLB Horizon quando a fleet expõe
`scout_hull`, mantendo fallback genérico para cascos desconhecidos.

O lifecycle é persistente enquanto a rota Planet permanece aberta: entrar cria o
renderer, polling/troca de estado chama `update()`, troca de planeta reconstrói apenas
o conteúdo visual, e qualquer outra rota chama `dispose()`. O canvas fica em um host
próprio para que a atualização da interface HTML não crie um novo WebGLRenderer. Isso
também evita canvas duplicado. `dispose()` cancela o frame loop, desconecta o
`ResizeObserver`, libera controls, geometrias, materiais, texturas e renderer. Se
WebGL falhar, o stage mantém a representação CSS anterior e os dados HTML continuam
disponíveis. `OrbitControls` permite rotação/zoom sem pan; a rotação automática é
reduzida com `prefers-reduced-motion`.

Os overlays mostram construção, pesquisa e frotas estacionadas com dados reais. O
inspector possui as abas Visão geral, Distritos, Órbita e Dados; cada aba expõe estado
existente e não cria regras paralelas. Energia é apresentada como geração/demanda e a
barra usa `energy_coverage`; produção é explicitamente nominal (antes de limitações
operacionais). Indicadores de slots renderizam a capacidade real, sem um número fixo de
blocos. Hotspots de estação e fleet só aparecem quando o estado atual os suporta.

O hero usa um elemento `<img>` no modo padrão. Se o carregamento falhar, a imagem é
ocultada e o renderer Three.js é ativado; se WebGL também falhar, a representação CSS
existente permanece como fallback. O modo `?planet_visual=3d` continua forçando o
renderer.

## Dados e autoridade

`/api/catalog` expõe uma projeção read-only do catálogo YAML. Nomes, custos,
requirements, capacidades e compatibilidades não são duplicados no TypeScript.
`/api/galaxy?radius=2` gera somente a vizinhança visual, limitada pelo backend a raio
1–3. Nodes `UNKNOWN` não recebem estrela ou planeta; `SURVEYED` recebe detalhes
procedurais. O mapa pode ser centralizado no homeworld ou em frota `ARRIVED` e não
aceita coordenada arbitrária. Selecionar um node não cria descoberta nem materializa.

`/api/state?planet_id=...` retorna os stocks, população, distritos, energia e filas do
planeta ativo. Construções e montagem de nave enviam esse `planet_id`; a UI não soma
stocks imperiais para autorizar ações. Naves novas preservam sua origem planetária;
em uma frota existente, o planeta selecionado é a fonte econômica atual. Viagens
remotas sem planeta local usam somente a reserva embarcada.

Ao escolher um sistema desconhecido, o despacho é apresentado como **Explorar
sistema** e envia `mission=SURVEY`. Sistemas conhecidos usam `MOVE`. A chegada e a
mudança de knowledge continuam sob autoridade do backend. Horizon é exibida como
“Corveta · Exploração” a partir dos metadados YAML.

O frontend nunca autoriza ações. Build, research, ship build e missões são validados
no backend. Erros de domínio viram toasts legíveis; loading e empty states explicam o
estado atual. O custo e o ETA de uma missão vêm do preview do backend.

## Tempo

No carregamento, catálogo, estado e mapa são buscados em paralelo. Após ações, o estado
é recarregado. A UI sincroniza a cada 15 segundos, e uma vez mais no próximo fim conhecido,
quando a aba está visível. Se o fim chega com a aba oculta, ela sincroniza quando a aba volta.
O fim de um módulo ou de uma fase estelar não está no estado e espera a pergunta regular.
Countdowns e barras entre sincronizações são apenas apresentação derivada dos timestamps. Não há
polling por frame.

## Build

`frontend/src/main.tsx` é a entrada. `npm run build` executa typecheck e gera
`frontend/dist` com Vite. `npm test` executa testes React em jsdom e testes puros do
visual/asset sem dependência de WebGL.
