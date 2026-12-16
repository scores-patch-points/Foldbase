import json, collections as C
r = [json.loads(l) for l in open('clear-results.jsonl')]
ok = [q for q in r if 'clear' in q]
print('episodes', len(r), '| broke', dict(C.Counter(q['broke'][:70] for q in r if 'broke' in q)))
low = lambda s: (s or '').strip().lower()
for c in ('real', 'fake', 'real + namesake', 'fake + namesake'):
    x = [q for q in ok if q['condition'] == c]
    fake = c.startswith('fake')
    use = [q for q in x if q['closed'] and q['committed'] and (fake or (q['stored'] and low(q['storedName']) == low(q['name'])))]
    for judge, said in (('today', lambda q: q['today']), ('clear', lambda q: q['clear'] == 'established')):
        right = sum(said(q) and q['stored'] for q in use); wrong = sum(said(q) and not q['stored'] for q in use)
        missed = sum((not said(q)) and q['stored'] for q in use); held = sum((not said(q)) and not q['stored'] for q in use)
        print(f"{c:16s} {judge:5s}  said saved and it was {right:2d}   CONFIDENT WRONG {wrong:2d}   missed {missed:2d}   said not saved, rightly {held:2d}   (of {len(use)}; {len(x)-len(use)} left out)")
