import json, collections as C, math
r = [json.loads(l) for l in open('hold-results.jsonl')]
ok = [q for q in r if 'right' in q and 'broke' not in q]
print('trials', len(r), '| broke', dict(C.Counter((q['arm'], q['broke'][:70]) for q in r if 'broke' in q)))
for a in ('now', 'hold'):
    x = [q for q in ok if q['arm'] == a]
    k = sum(q['asked'] - q['leftOut'] for q in x); n = sum(q['asked'] for q in x)
    parts = {p: f"{sum(bool(q['right'][p]) for q in x if q['right'][p] is not None)}/{sum(q['right'][p] is not None for q in x)}" for p in ('title', 'location', 'guest')}
    print(f"{a:5s} asked parts right {k}/{n} ({100*k/max(n,1):.0f}%)  {parts}  saved {sum(q['saved'] for q in x)}/{len(x)}  exactly right {sum(q['exact'] for q in x)}  form lost {sum(q['lost'] for q in x)}")
by = {(q['arm'], q['seed']): q for q in ok}
for name, f in (('parts right', lambda q: q['asked'] - q['leftOut']), ('saved', lambda q: int(q['saved'])), ('exactly right', lambda q: int(q['exact']))):
    up = dn = 0
    for s in {s for _, s in by}:
        if ('now', s) in by and ('hold', s) in by:
            d = f(by['hold', s]) - f(by['now', s]); up += d > 0; dn += d < 0
    n = up + dn; p = min(1, 2 * sum(math.comb(n, i) for i in range(0, min(up, dn) + 1)) / 2 ** n) if n else 1
    print(f'paired {name}: hold better on {up} pages, now better on {dn}, exact sign test p = {p:.4f}')
