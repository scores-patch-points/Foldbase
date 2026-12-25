import json, collections as C, math
r = [json.loads(l) for l in open('whole-results.jsonl')]
print('trials', len(r), '| broke', dict(C.Counter((q['arm'], q['broke'][:60]) for q in r if 'broke' in q)))
A = ('without', 'ground', 'both')
for a in A:
    x = [q for q in r if q['arm'] == a and 'saved' in q]
    print(f"{a:8s} saved {sum(q['saved'] for q in x):2d}/{len(x)}  exactly right {sum(q['exact'] for q in x):2d}  form lost {sum(q['lost'] for q in x):2d}  asked parts left out {sum(q['leftOut'] for q in x):3d}/{sum(q['asked'] for q in x)}")
print('saved, by layout:')
for f in sorted({q.get('flow') for q in r if q.get('flow')}):
    print(f'   {f:10s}', '  '.join(f"{a} {sum(q['saved'] for q in r if q.get('flow') == f and q['arm'] == a and 'saved' in q):2d}/{sum(1 for q in r if q.get('flow') == f and q['arm'] == a and 'saved' in q):<2d}" for a in A))
by = {(q['arm'], q['seed']): q for q in r if 'saved' in q}
for k in ('saved', 'exact'):
    up = dn = 0
    for s in {s for _, s in by}:
        if ('both', s) in by and ('without', s) in by:
            b, w = by['both', s][k], by['without', s][k]; up += b and not w; dn += w and not b
    n = up + dn; p = min(1, 2 * sum(math.comb(n, i) for i in range(0, min(up, dn) + 1)) / 2 ** n) if n else 1
    print(f'paired {k}: both only {up}, without only {dn}, exact sign test p = {p:.3f}')
