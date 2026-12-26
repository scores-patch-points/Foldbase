"""The AI gate's judge: names, places and numbers in text, read on this computer. One JSON list of texts a line in, one list of span lists a line out.
Adapted from the Fold's scripts/pii/engine.py. It can only seal more (ai-wall.mjs), never let a word through. Needs presidio-analyzer and a spaCy model (local/ai-reader.mjs)."""
import json, socket, sys

def shut(*a, **k):
    raise OSError("the judge does not use the network")

# a library here fetches a list of web domains when it can. This program reads private text: it opens no connection. Not a sandbox: it stops what a library does by habit.
socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = shut

def main():
    from presidio_analyzer import AnalyzerEngine
    from presidio_analyzer.nlp_engine import NlpEngineProvider
    model = sys.argv[1] if len(sys.argv) > 1 else "en_core_web_lg"
    nlp = NlpEngineProvider(nlp_configuration={"nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": model}]}).create_engine()
    engine = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
    print(json.dumps({"ready": model}), flush=True)
    for line in sys.stdin:
        out = []
        for text in json.loads(line):
            art = nlp.process_text(text, "en")
            spans = [[r.start, r.end] for r in engine.analyze(text=text, language="en", score_threshold=0.35, nlp_artifacts=art)]
            spans += [[t.idx, t.idx + len(t.text)] for t in art.tokens if t.pos_ == "PROPN"]
            # JavaScript counts UTF-16 units, Python counts characters
            at = lambda i: len(text[:i].encode("utf-16-le")) // 2
            out.append([{"start": at(a), "end": at(b)} for a, b in spans])
        print(json.dumps(out), flush=True)

main()
