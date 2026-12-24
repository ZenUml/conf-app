set -eo pipefail
export ATLASSIAN_OTP=AAAAAAAAAAAAAAAA
for APP in zenuml-lite@prod zenuml-full@prod diagramly@prod zenuml-lite@stg zenuml-full@stg diagramly@stg; do
 export APP
 for dir in .context/base .; do
 (cd "$dir/tests/e2e-tests"
 for shard in 1 2 3 4 5; do
 echo "Shard $shard"
 node_modules/.bin/playwright test --list --project=auth --project=insert --project=feedback --shard=$shard/5 --reporter=list
 done
 node_modules/.bin/playwright test --list --project=auth --project=pages --project=render --project=insert --project=feedback --project=syntax-validation --reporter=list
 ) | sed -E 's/:[0-9]+:[0-9]+ ›/ ›/' > ".context/$APP-${dir##*/}"
 done
 diff -u ".context/$APP-base" ".context/$APP-."
 echo "$APP identical across five shards and all-suite collection"
 grep '^Total:' ".context/$APP-."
done
