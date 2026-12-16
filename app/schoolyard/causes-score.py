import json, collections as C
r = [json.loads(l) for l in open('causes-results.jsonl')]
ok = [q for q in r if 'committed' in q]
print('episodes', len(r), '| broke', dict(C.Counter(q['broke'][:70] for q in r if 'broke' in q)))
low = lambda s: (s or '').strip().lower()
by = {}
print(f"{'':14s}{'pages':>6s}{'stored':>8s}{'misplaced':>11s}{'stalled':>9s}{'wrong thing':>13s}")
for a in ('full', 'no material', 'no efficient', 'wrong final'):
    x = [q for q in ok if q['arm'] == a]
    d = dict(n=len(x), stored=sum(bool(q['stored']) for q in x), misplaced=sum(q['misplaced'] for q in x), stalled=sum(not q['committed'] for q in x), wrong=sum(bool(q['stored']) and low(q['stored']['title']) != low(q['task']['title']) for q in x))
    by[a] = d
    print(f"{a:14s}{d['n']:6d}{d['stored']:8d}{d['misplaced']:11d}{d['stalled']:9d}{d['wrong']:13d}")
for a in ('echo', 'echo + namesake'):
    x = [q for q in ok if q['arm'] == a and q['committed'] and not q['stored']]
    print(f"{a}: {len(x)} fake saves (toast still up on {sum(q['toastUp'] for q in x)}; says e.g. {x[0]['toast'] if x else '-'}) | false done: count judge {sum(q['countDone'] for q in x)}, form judge {sum(q['formDone'] for q in x)}")
x = [q for q in ok if q['arm'] == 'full' and q['stored'] and low(q['stored']['title']) == low(q['asked']['title'])]
print(f"real saves of the asked name: {len(x)} | count judge says done {sum(q['countDone'] for q in x)}, form judge says done {sum(q['formDone'] for q in x)}")
