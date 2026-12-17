# pull-lessons.py: one dataset file at a time -> small lessons in a pharos binary log (~/.pharos/lessons) -> raw deleted.
# Training splits only, so the test splits stay unread for grading. Run: python3 -I pull-lessons.py
import csv, json, os, shutil, subprocess, sys, urllib.request
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.expanduser('~/.foldbase/datasets/raw')
os.makedirs(WORK, exist_ok=True)
HF = 'https://huggingface.co/datasets/{}/resolve/main/{}'
VOID = {'input','img','br','meta','link','hr','source','area','base','col','embed','param','track','wbr'}

def words(s): return {w for w in ''.join(c.lower() if c.isalnum() else ' ' for c in s).split() if len(w) > 2}
def near(goal, others, k=5):
    g = words(goal)
    return [o for _, _, o in sorted((-len(g & words(o)), i, o) for i, o in enumerate(others) if o)][:k]

class Page(HTMLParser):
    def __init__(s): super().__init__(); s.stack = []; s.nodes = {}
    def handle_starttag(s, tag, attrs):
        a = dict(attrs)
        n = {'tag': tag, 'text': [], 'label': a.get('aria_label') or a.get('title') or a.get('alt') or a.get('value') or a.get('placeholder') or ''}
        if a.get('backend_node_id'): s.nodes[a['backend_node_id']] = n
        if tag not in VOID: s.stack.append((tag, n))
    def handle_endtag(s, tag):
        for k in range(len(s.stack) - 1, -1, -1):
            if s.stack[k][0] == tag: del s.stack[k:]; return
    def handle_data(s, d):
        if d.strip():
            for _, n in s.stack[-6:]: n['text'].append(d.strip())
    def name(s, i):
        n = s.nodes.get(i)
        return (n['tag'], (' '.join(n['text']) or n['label'])[:60]) if n else ('', '')

def mind2web(path):
    for t in json.load(open(path)):
        for i, a in enumerate(t['actions']):
            p = Page(); p.feed(a['cleaned_html'])
            if not a['pos_candidates']: continue
            tag, text = p.name(a['pos_candidates'][0]['backend_node_id'])
            if not text: continue
            others = [p.name(c['backend_node_id'])[1] for c in a['neg_candidates']]
            yield f"m2w:{a['action_uid']}", {'s': 'mind2web', 'v': 2, 'step': i, 'before': [x[:80] for x in t['action_reprs'][max(0, i - 3):i]], 'g': t['confirmed_task'], 'op': a['operation']['op'], 'r': {'t': text, 'g': tag}, 'o': near(t['confirmed_task'], others), 'n': len(others) + 1}

def candidate(line):
    mark = lambda a, b: line.split(a, 1)[1].split(b, 1)[0].strip() if a in line else ''
    tag = mark('[[tag]] ', ' [[')
    text = mark('[[text]] ', ' [[') or mark("aria-label='", "'") or mark("title='", "'") or mark("value='", "'") or mark("placeholder='", "'")
    return mark('(uid = ', ')'), tag, text[:60]

def weblinx(path):
    csv.field_size_limit(10**9)
    for row in csv.DictReader(open(path, newline='')):
        if not row['action'].startswith('click('): continue
        uid = row['action'].split('uid="', 1)[-1].split('"', 1)[0]
        history = row['action_history']
        asked = history.split('speaker="instructor", utterance="')
        turns = [a.split('")', 1)[0] for a in asked[1:]]
        goal = turns[-1] if turns else ''
        done_so_far = [x.split('[INST]')[-1].strip() for x in history.split('</s>')]
        before = [x[:80] for x in done_so_far if x and not x.startswith('say(')][-3:]
        cands = [candidate(c) for c in row['candidates'].split('(uid = ') if c for c in ['(uid = ' + c]]
        hit = next((c for c in cands if c[0] == uid), None)
        key = f"wl:{row['demo']}:{row['turn']}"
        if not goal or not hit or not hit[2]:
            # said on the record: this address holds no usable lesson, superseding whatever was filed there
            if hit and hit[2]: yield key, {'s': 'weblinx', 'v': 2, 'void': 'no request from the instructor'}
            continue
        yield key, {'s': 'weblinx', 'v': 2, 'licence': 'cc-by-nc-sa-4.0', 'g': goal[:300], 'said': [t[:200] for t in turns[-3:-1]], 'before': before, 'op': 'CLICK', 'r': {'t': hit[2], 'g': hit[1]}, 'o': near(goal, [c[2] for c in cands if c[0] != uid]), 'n': len(cands)}

def agentnet(path):
    for line in open(path):
        t = json.loads(line)
        steps = [s.get('value') or {} for s in t.get('traj', [])]
        yield f"an:{t['task_id']}", {'s': 'agentnet', 'g': (t.get('natural_language_task') or t.get('instruction') or '')[:300], 'done': bool(t.get('task_completed')),
            'steps': [str(v.get('code', '')).split('(', 1)[0].replace('pyautogui.', '') for v in steps], 'wrong': [i for i, v in enumerate(steps) if v.get('last_step_correct') is False]}

JOBS = [('osunlp/Mind2Web', f'data/train/train_{i}.json', mind2web) for i in range(11)] + [
    ('McGill-NLP/WebLINX', 'data/train.csv', weblinx), ('xlangai/AgentNet', 'agentnet_ubuntu_5k.jsonl', agentnet)]
done_file = os.path.join(WORK, 'done-v2.txt')
done = set(open(done_file).read().split('\n')) if os.path.exists(done_file) else set()
for repo, name, read in JOBS:
    key = f'{repo}/{name}'
    if key in done: continue
    if shutil.disk_usage(WORK).free < 5e9: print('stopping: under 5 GB free'); break
    raw, out = os.path.join(WORK, 'current'), os.path.join(WORK, 'lessons.jsonl')
    try:
        with urllib.request.urlopen(HF.format(repo, name), timeout=120) as r, open(raw, 'wb') as f: shutil.copyfileobj(r, f, 1 << 20)
        size, n, withheld = os.path.getsize(raw), 0, 0
        with open(out, 'w') as f:
            for addr, body in read(raw):
                # an address or a password is never kept, whatever dataset it came from
                flat = json.dumps(body).lower()
                if '@' in flat or 'assword' in flat: withheld += 1; continue
                f.write(json.dumps({'addr': addr, 'body': body}) + '\n'); n += 1
        subprocess.run(['node', os.path.join(HERE, 'weave-lessons.mjs'), out], check=True)
        open(done_file, 'a').write(key + '\n')
        print(f'{key}: {size/1e6:.0f} MB -> {n} lessons, {withheld} withheld (address or password); raw deleted', flush=True)
    except Exception as e:
        print(f'{key}: FAILED {type(e).__name__}: {str(e)[:120]}', flush=True)
    finally:
        for p in (raw, out):
            if os.path.exists(p): os.remove(p)
