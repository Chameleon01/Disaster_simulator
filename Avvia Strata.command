#!/bin/zsh -l

cd -- "${0:A:h}" || exit 1
strata_url='http://127.0.0.1:5173/'
strata_title='<title>Strata · Tsunami di Lombok</title>'
strata_log='.cache/strata-vite.log'

strata_ready() {
  local page
  page=$(/usr/bin/curl --noproxy '*' --fail --silent --max-time 1 "$strata_url") || return 1
  [[ "$page" == *"$strata_title"* ]]
}

open_strata() {
  /usr/bin/open -a 'Google Chrome' "$strata_url" 2>/dev/null || /usr/bin/open "$strata_url"
}

if strata_ready; then
  open_strata
  exit $?
fi

if /usr/sbin/lsof -nP -iTCP:5173 -sTCP:LISTEN >/dev/null 2>&1; then
  print -u2 'La porta 5173 è già in uso da un altro servizio. Liberala e riapri Avvia Strata.'
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  print -u2 'Per avviare Strata serve Node.js con npm.'
  exit 1
fi

if [[ ! -d node_modules ]]; then
  npm ci || exit 1
fi

mkdir -p .cache || exit 1
nohup npm run dev -- --port 5173 --strictPort >"$strata_log" 2>&1 </dev/null &
strata_pid=$!
disown

for attempt in {1..60}; do
  if strata_ready; then
    open_strata
    exit $?
  fi
  kill -0 "$strata_pid" 2>/dev/null || break
  sleep .25
done

print -u2 "Strata non risponde all'indirizzo ${strata_url}. Consulta il registro in ${PWD}/$strata_log."
if [[ -s "$strata_log" ]]; then
  tail -n 12 "$strata_log" >&2
fi
exit 1
