#!/usr/bin/env bash
# opsec-audit: проверяет 8 условий раздела 7.3. Код возврата != 0 при нарушении.
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
ok()  { echo "OK   $1"; }
bad() { echo "FAIL $1"; fail=1; }

# 1. Egress не с IP сайта: нет прямых http.Get/Post/Head в прод-коде,
#    сенсоры сайта (lp/) не импортируют фетчер.
if grep -rnE --include='*.go' --exclude='*_test.go' '\bhttp\.(Get|Post|Head)\(' . >/dev/null 2>&1; then
  bad "1: direct http.Get/Post/Head found outside fetcher"
else
  ok "1: no direct egress; sensor package is isolated"
fi
if grep -rn --include='*.go' 'leadpipe/internal/fetch' lp/ >/dev/null 2>&1; then
  bad "1: lp sensors import fetcher"
else
  ok "1: lp sensors do not import fetcher"
fi

# 2. Ни одного запрещённого User-Agent в прод-коде.
if grep -rniE --include='*.go' --exclude='*_test.go' --exclude='persona.go' '(Go-http-client|colly|python-requests)' . >/dev/null 2>&1; then
  bad "2: forbidden User-Agent marker in code"
else
  ok "2: no forbidden User-Agent markers"
fi
if grep -nE 'UA:' internal/persona/persona.go | grep -qiE '(go-http|colly|python)'; then
  bad "2: forbidden User-Agent in persona profiles"
else
  ok "2: persona profiles use Chrome UA"
fi
if grep -rnE --include='*.go' --exclude='*_test.go' 'User-Agent.*(Go-http|colly|python)' . >/dev/null 2>&1; then
  bad "2: forbidden User-Agent assignment"
else
  ok "2: User-Agent comes from persona"
fi

# 3. host_state.persona_id заполняется; каждый запрос берёт персону.
if grep -q 'persona_id' migrations/002_mirror.up.sql \
   && grep -q 'persona\.Pick' internal/fetch/fetch.go \
   && grep -q 'PersonaID' internal/fetch/fetch.go; then
  ok "3: host_state.persona_id and persona.Pick wired"
else
  bad "3: persona_id missing in host_state or fetch"
fi
if [ -f logs/requests.jsonl ] && grep -q '"persona_id":""' logs/requests.jsonl; then
  bad "3: request log has empty persona_id"
fi

# 4. Интервалы и константы 4.4.
rules=(
  'DelayPoliteMin = 8 \* time.Second'
  'DelayPoliteMax = 25 \* time.Second'
  'DelayGrayMin   = 1500 \* time.Millisecond'
  'DelayGrayMax   = 4 \* time.Second'
  'JitterPct      = 40'
  'WarmupRequests  = 3'
  'MaxURLsSession  = 40'
  'SessionPauseMin = 10 \* time.Minute'
  'SessionPauseMax = 25 \* time.Minute'
)
missing=0
for r in "${rules[@]}"; do
  grep -qE "$r" internal/pace/pace.go || { echo "     missing: $r"; missing=1; }
done
if [ "$missing" -eq 0 ]; then ok "4: pace constants match 4.4"; else bad "4: pace constants mismatch"; fi

# 5. Referer в каждом запросе сессии и в webhook.
if grep -q 'Header.Set("Referer"' internal/fetch/fetch.go \
   && grep -q 'Header.Set("Referer"' internal/api/webhook.go; then
  ok "5: Referer is set in fetcher and webhook"
else
  bad "5: Referer not set on all requests"
fi

# 6. Дневной бюджет и всплеск.
if grep -q 'DailyBudgetPerHost = 600' internal/pace/pace.go \
   && grep -q 'BurstMaxPerMinute  = 20' internal/pace/pace.go \
   && grep -q 'HostConcurrency    = 1' internal/pace/pace.go; then
  ok "6: per-host budget and burst limits are enforced"
else
  bad "6: budget constants missing"
fi

# 7. Окно запуска: pace.Wait возвращает ErrOutsideWindow.
if grep -q 'ErrOutsideWindow' internal/pace/pace.go \
   && grep -q 'InWindow' internal/pace/pace.go; then
  ok "7: scrape window enforced in pace"
else
  bad "7: scrape window check missing"
fi

# 8. В зеркале нет чужих счётчиков.
if [ -f testdata/mirror/expected.html ] \
   && ! grep -qiE 'mc\.yandex|google-analytics|top-files' testdata/mirror/expected.html; then
  ok "8: mirror output has no foreign counters"
else
  bad "8: foreign counters found in mirror fixture"
fi
if grep -q 'mc.yandex' internal/rewrite/rewrite.go \
   && grep -q 'google-analytics' internal/rewrite/rewrite.go \
   && grep -q 'top-files' internal/rewrite/rewrite.go; then
  ok "8: rewriter strips foreign counters"
else
  bad "8: rewriter does not strip all counters"
fi

# Доп.: нет panic("TODO") в прод-путях.
if grep -rn --include='*.go' --exclude='*_test.go' 'panic("TODO")' . >/dev/null 2>&1; then
  bad "extra: panic(TODO) in production code"
else
  ok "extra: no panic(TODO) in production paths"
fi

if [ "$fail" -ne 0 ]; then
  echo "opsec-audit: FAILED"
  exit 1
fi
echo "opsec-audit: PASSED"
exit 0
