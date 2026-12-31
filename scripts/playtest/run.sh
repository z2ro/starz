#!/bin/sh
# Plays StarZ through the public API, from an empty database, and prints the record.
#
#   scripts/playtest/run.sh                 the match, up to the Stargrave
#   scripts/playtest/run.sh speeds [A B]    two servers at the same time up to tier III, at speeds A and B
#
# SPEED, MINUTES (limit) and OUT (folder of the record) may be set. Needs only docker. Everything it creates starts
# with $PREFIX and is removed at the end.
set -eu
cd "$(dirname "$0")/../.."
PREFIX=${PREFIX:-starz-play1}
OUT=${OUT:-$(mktemp -d)}
mkdir -p "$OUT"
IMAGE=$PREFIX-app NET=$PREFIX-net

clean() {
    docker ps -aq --filter "name=^$PREFIX-" | xargs -r docker rm -fv >/dev/null
    docker network rm "$NET" >/dev/null 2>&1 || true
    [ -n "${KEEP_IMAGE:-}" ] || docker image rm "$IMAGE" >/dev/null 2>&1 || true
}
trap clean EXIT
trap 'exit 130' INT TERM

serve() { # name, speed
    docker run -d --name "$PREFIX-$1-db" --network "$NET" --cpus .9 --memory 512m --tmpfs /var/lib/postgresql/data \
        -e POSTGRES_DB=universe -e POSTGRES_USER=universe -e POSTGRES_PASSWORD=playtest_only postgres:17-alpine >/dev/null
    until docker exec "$PREFIX-$1-db" pg_isready -q -h 127.0.0.1 -U universe -d universe; do sleep 1; done
    docker run -d --name "$PREFIX-$1" --network "$NET" --cpus 1.25 --memory 512m \
        -e DATABASE_URL="postgresql+psycopg://universe:playtest_only@$PREFIX-$1-db:5432/universe" \
        -e STARZ_UNIVERSE_SEED=STARZ-PERSISTENT -e STARZ_SPEED="$2" "$IMAGE" >/dev/null
    until docker exec "$PREFIX-$1" python -c "import urllib.request as u; u.urlopen('http://localhost:8000/health')" 2>/dev/null; do sleep 1; done
}

play() { # name, arguments of match.py
    name=$1; shift
    docker run --name "$PREFIX-$name-bot" --network "$NET" --cpus .4 --memory 192m --user "$(id -u):$(id -g)" \
        -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -v "$PWD/scripts/playtest:/bot:ro" -v "$OUT:/out" \
        python:3.12-bookworm python /bot/match.py "$PREFIX-$name" --minutes "${MINUTES:-85}" "$@"
}

clean
docker build -q -t "$IMAGE" -f scripts/playtest/Dockerfile . >/dev/null
docker network create "$NET" >/dev/null
if [ "${1:-}" = speeds ]; then
    A=${2:-500} B=${3:-1500}
    serve slow "$A"; serve fast "$B"
    play slow --until tier3 >"$OUT/slow.txt" 2>&1 & first=$!
    play fast --until tier3 >"$OUT/fast.txt" 2>&1 & second=$!
    wait $first || true; wait $second || true
    docker logs "$PREFIX-slow" >"$OUT/slow-server.log" 2>&1; docker logs "$PREFIX-fast" >"$OUT/fast-server.log" 2>&1
    python3 -c "import sys; sys.path.insert(0, 'scripts/playtest'); from record import compare; print(compare(*sys.argv[1:]))" \
        "$OUT/$PREFIX-slow.json" "$OUT/$PREFIX-fast.json"
else
    serve match "${SPEED:-1500}"
    play match
    docker logs "$PREFIX-match" >"$OUT/match-server.log" 2>&1
    echo "Erros no log do servidor: $(grep -c 'Traceback' "$OUT/match-server.log" || true)"
fi
echo "Registro em $OUT"
