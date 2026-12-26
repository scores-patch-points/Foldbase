import json, collections as C
r = [json.loads(l) for l in open('why-results.jsonl')]
ok = [q for q in r if 'broke' not in q]
P = [p for q in ok for p in q['parts']]
print('pages', len(ok), 'broke', len(r) - len(ok), '| asked parts', len(P))
for why, n in C.Counter(p['why'] for p in P).most_common():
    by = C.Counter(p['part'] for p in P if p['why'] == why)
    print(f'{n:3d}  {100*n/len(P):3.0f}%  {why:44s}', dict(by))
for why in ('misread the request', 'typed before its box had appeared', 'its box was in view, chose another', 'read right, never typed', 'typed in the right box, lost before saving'):
    ex = [p for p in P if p['why'] == why][:4]
    for p in ex: print(f'   {why[:28]:28s} {p["part"]:8s} want={p["want"]!r} read={p["read"]!r} went to {p["boxes"]}')
