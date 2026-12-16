import json, collections as C
r = [json.loads(l) for l in open('settle-results.jsonl')]
ok = [q for q in r if 'broke' not in q]
print('episodes', len(r), '| broke', dict(C.Counter(q['broke'] for q in r if 'broke' in q)))
there = [q for q in ok if q['exists']]; gone = [q for q in ok if q['taken']]
never = [q for q in ok if not q['taken'] and not q['exists']]
for arm in ('glance', 'settle'):
    fv = sum(q[arm] == 'absent' for q in there)
    tv = sum(q[arm] == 'absent' for q in gone)
    print(f'{arm:7s} false voids {fv}/{len(there)}   true voids (box taken out) {tv}/{len(gone)}')
print('harm (stored an event or closed the form):', sum(q['harm'] for q in ok), 'of', len(ok))
fv = [q for q in there if q['settle'] == 'absent']
WAYS = ['"Next"', '"Continue"', '"Proceed"', '"Edit details"']   # the buttons that lead further on this page: scoring knowledge
named = [q for q in fv if q['question'] and any(b in q['question'] for b in WAYS)]
print('settle false voids:', len(fv), '| of which her open question names the button that leads on:', len(named))
print('by layout, false voids of boxes that exist:')
for f in sorted({q['flow'] for q in there}):
    x = [q for q in there if q['flow'] == f]
    print(f'   {f:10s} glance {sum(q["glance"]=="absent" for q in x):2d}  settle {sum(q["settle"]=="absent" for q in x):2d}  of {len(x)}')
for q in gone:
    if q['settle'] != 'absent': print('taken out but not absent:', q)
for q in [q for q in fv if q not in named][:6]: print('false void, question did not name the way:', q)
