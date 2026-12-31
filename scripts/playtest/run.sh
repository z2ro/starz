#!/bin/sh
# Plays StarZ through the public API, from an empty database, and prints the record.
#
#   scripts/playtest/run.sh                 the match, up to the fight of the Stargrave and the peace after it
#   scripts/playtest/run.sh speeds [A B]    two servers at the same time up to tier III, at speeds A and B
#
# SPEED, MINUTES (limit of the match), WAIT (limit in seconds for a server to answer) and OUT (folder of the record) may
# be set. Needs docker, and python3 to compare two speeds. Its containers, network and image start with $PREFIX and are
# removed at the end; the record stays in OUT.
# Exit code: 0 when the match reached its goal (its battle reports have the Stargrave attacking and being attacked), 3 when
# it ended without that, another one for a failure.
set -eu
OUT=${OUT:-$(mktemp -d)}
mkdir -p "$OUT"
OUT=$(realpath "$OUT") # docker takes a relative folder as the name of a volume.
cd "$(dirname "$0")/../.."
# The id keeps this run apart from any other, also one with the same PREFIX.
RUN=${PREFIX:-starz-play1}-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ')
LABEL=starz-playtest=$RUN IMAGE=$RUN-app NET=$RUN-net
servers='' bots='' child='' maker=''

clean() {
    trap '' INT TERM HUP
    set +e
    [ -z "$child" ] || { kill "$child"; wait "$child"; } 2>/dev/null
    [ -z "$maker" ] || wait "$maker" # Docker ends what it began to create, so the lists below are complete.
    for name in $servers; do
        setsid -w docker logs "$RUN-$name" >"$OUT/$RUN-$name-server.log" 2>&1
        echo "Erros no log do servidor $name: $(grep -c Traceback "$OUT/$RUN-$name-server.log")"
    done
    # In a session of its own: docker listens to Ctrl+C even when this shell ignores it.
    setsid -w docker ps -aq --filter "label=$LABEL" | setsid -w xargs -r docker rm -fv >/dev/null
    setsid -w docker network ls -q --filter "label=$LABEL" | setsid -w xargs -r docker network rm >/dev/null
    setsid -w docker image ls -q --filter "label=$LABEL" | setsid -w xargs -r docker image rm >/dev/null
    echo "Registro em $OUT"
}
trap clean EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

long() { # command: a signal ends the shell at once only while it waits for a job
    "$@" >/dev/null & child=$!
    wait "$child"
    child=''
}

make() { # arguments of docker that create something: no signal of this script or of the terminal cuts it in the middle
    setsid docker "$@" >/dev/null & maker=$!
    wait "$maker"
    maker=''
}

image() { # name: downloads it here, where a signal may stop it
    docker image inspect "$1" >/dev/null 2>&1 || long docker pull -q "$1"
}

fail() { # container, what happened
    echo "$RUN-$1 $2. Fim do log:"
    docker logs --tail 30 "$RUN-$1"
    exit 1
} >&2

alive() { # container
    [ "$(docker inspect -f '{{.State.Running}}' "$RUN-$1")" = true ] || fail "$1" 'parou'
}

ready() { # container, command that works when it is ready
    name=$1 end=$(($(date +%s) + ${WAIT:-120})); shift
    until docker exec "$RUN-$name" "$@" >/dev/null 2>&1; do
        alive "$name"
        [ "$(date +%s)" -lt "$end" ] || fail "$name" "não respondeu em ${WAIT:-120} s"
        sleep 1
    done
}

serve() { # name, speed
    make run -d --name "$RUN-$1-db" --label "$LABEL" --network "$NET" --cpus .9 --memory 512m --tmpfs /var/lib/postgresql/data \
        -e POSTGRES_DB=universe -e POSTGRES_USER=universe -e POSTGRES_PASSWORD=playtest_only postgres:17-alpine
    ready "$1-db" pg_isready -q -h 127.0.0.1 -U universe -d universe
    make run -d --name "$RUN-$1" --label "$LABEL" --network "$NET" --cpus 1.25 --memory 512m \
        -e DATABASE_URL="postgresql+psycopg://universe:playtest_only@$RUN-$1-db:5432/universe" \
        -e STARZ_UNIVERSE_SEED=STARZ-PERSISTENT -e STARZ_SPEED="$2" "$IMAGE"
    servers="$servers $1"
    ready "$1" python -c "import urllib.request as u; u.urlopen('http://localhost:8000/health', timeout=5)"
}

play() { # name, arguments of match.py; the bot runs in the background
    name=$1; shift
    make create --name "$RUN-$name-bot" --label "$LABEL" --network "$NET" --cpus .4 --memory 192m --user "$(id -u):$(id -g)" \
        -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -v "$PWD/scripts/playtest:/bot:ro" -v "$OUT:/out" \
        python:3.12-bookworm python /bot/match.py "$RUN-$name" --minutes "${MINUTES:-85}" "$@"
    if [ $# = 0 ]; then docker start -a "$RUN-$name-bot" & else docker start -a "$RUN-$name-bot" >"$OUT/$RUN-$name.txt" 2>&1 & fi
    bots="$bots $!"
}

finish() { # waits for the bots while their servers live; keeps the last exit code that is not 0
    code=0
    for bot in $bots; do
        while kill -0 "$bot" 2>/dev/null; do
            for name in $servers; do alive "$name-db"; alive "$name"; done
            sleep 2
        done
        wait "$bot" || code=$?
    done
}

long docker build -q --label "$LABEL" -t "$IMAGE" -f scripts/playtest/Dockerfile .
make network create --label "$LABEL" "$NET"
image postgres:17-alpine
image python:3.12-bookworm
if [ "${1:-}" = speeds ]; then
    serve slow "${2:-500}"; serve fast "${3:-1500}"
    play slow --until tier3; play fast --until tier3
    finish
    [ "$code" = 0 ] || tail -n 3 "$OUT/$RUN-slow.txt" "$OUT/$RUN-fast.txt" >&2
    python3 -c "import sys; sys.path.insert(0, 'scripts/playtest'); from record import compare; print(compare(*sys.argv[1:]))" \
        "$OUT/$RUN-slow.json" "$OUT/$RUN-fast.json"
else
    serve match "${SPEED:-1500}"
    play match
    finish
fi
exit "$code"
