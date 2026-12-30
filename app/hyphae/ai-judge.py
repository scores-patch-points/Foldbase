"""The AI gate's judge: names, places and numbers in text, read on this computer. One JSON list of texts a line in, one list of span lists a line out.
Adapted from the Fold's scripts/pii/engine.py. It can only seal more (ai-wall.mjs), never let a word through. Needs presidio-analyzer and a spaCy model (local/ai-reader.mjs)."""
import json, socket, sys

def shut(*a, **k):
    raise OSError("the judge does not use the network")

# a library here fetches a list of web domains when it can. This program reads private text: it opens no connection. Not a sandbox: it stops what a library does by habit.
socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = shut

def main():
    from presidio_analyzer import AnalyzerEngine, Pattern, PatternRecognizer
    from presidio_analyzer.nlp_engine import NlpEngineProvider
    model = sys.argv[1] if len(sys.argv) > 1 else "en_core_web_lg"
    nlp = NlpEngineProvider(nlp_configuration={"nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": model}]}).create_engine()
    engine = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
    # two of the Fold's own (scripts/pii/engine.py): handles, and a street with its number
    engine.registry.add_recognizer(PatternRecognizer("HANDLE", patterns=[
        Pattern("at", r"(?<![\w.])@[A-Za-z0-9_.]{2,}", 0.8), Pattern("nick", r"\b[A-Za-z]{4,}_?\d{2,}\b", 0.6), Pattern("snake", r"\b[A-Za-z]+_\d{2,}\b", 0.6)]))
    engine.registry.add_recognizer(PatternRecognizer("ADDRESS", patterns=[
        Pattern("street", r"\b\d{1,5}\s+(?:[A-Za-z]+\s+){1,2}(?:st|street|ave|avenue|rd|road|blvd|lane|ln|dr|drive|way|ct|court)\b", 0.7)]))
    print(json.dumps({"ready": model}), flush=True)
    for line in sys.stdin:
        out = []
        for text in json.loads(line):
            art = nlp.process_text(text, "en")
            spans = [[r.start, r.end, r.entity_type] for r in engine.analyze(text=text, language="en", score_threshold=0.35, nlp_artifacts=art)]
            spans += [[t.idx, t.idx + len(t.text), "NAME"] for t in art.tokens if t.pos_ == "PROPN"]
            # JavaScript counts UTF-16 units, Python counts characters
            at = lambda i: len(text[:i].encode("utf-16-le")) // 2
            out.append([{"start": at(a), "end": at(b), "kind": k} for a, b, k in spans])
        print(json.dumps(out), flush=True)

main()
