"""The check for personal details before anything goes public: Microsoft Presidio exactly as published, with its own default rules and nothing added or taken out.
Presidio is open source (MIT). The version and the hash of every file installed are in local/ai-reader.lock; compare them with pypi.org.

  By hand, on any text file:   python pii-check.py --file page.txt
  From Foldbase:               one JSON list of texts a line in, one JSON answer a line out

"presidio" in the answer is everything Presidio reported: what kind, which of its rules, the score it gave, and where. Nothing is filtered here, however weak.
"nouns" is not Presidio's verdict: the words its language model (spaCy) takes for proper nouns. Foldbase shows those apart, as its own extra check."""
import json, socket, sys

def shut(*a, **k):
    raise OSError("the check does not use the network")

# a library here fetches a list of web domains when it can. This program reads private text: it opens no connection
socket.socket.connect = socket.socket.connect_ex = socket.create_connection = socket.getaddrinfo = shut

def main():
    from importlib.metadata import version
    from presidio_analyzer import AnalyzerEngine
    from presidio_analyzer.nlp_engine import NlpEngineProvider
    model = "en_core_web_lg"
    nlp = NlpEngineProvider(nlp_configuration={"nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": model}]}).create_engine()
    engine = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
    about = {"tool": "Microsoft Presidio", "version": version("presidio-analyzer"), "model": f"{model} {version('en-core-web-lg')}", "source": "https://pypi.org/project/presidio-analyzer/" + version("presidio-analyzer") + "/",
             "rules": sorted({f"{r.name}: {', '.join(r.supported_entities)}" for r in engine.registry.get_recognizers("en", all_fields=True)})}

    def check(text):
        art = nlp.process_text(text, "en")
        at = lambda i: len(text[:i].encode("utf-16-le")) // 2   # JavaScript counts UTF-16 units, Python counts characters
        found = engine.analyze(text=text, language="en", nlp_artifacts=art, return_decision_process=True)
        return {"presidio": [{"start": at(r.start), "end": at(r.end), "kind": r.entity_type, "score": round(r.score, 2), "rule": r.analysis_explanation.recognizer + (f" / {r.analysis_explanation.pattern_name}" if r.analysis_explanation.pattern_name else "")} for r in found],
                "nouns": [[at(t.idx), at(t.idx + len(t.text))] for t in art.tokens if t.pos_ == "PROPN"]}

    if len(sys.argv) == 3 and sys.argv[1] == "--file":
        text = open(sys.argv[2], encoding="utf-8").read()
        print(json.dumps({**about, "found": [{**f, "text": text.encode("utf-16-le")[f["start"] * 2:f["end"] * 2].decode("utf-16-le")} for f in check(text)["presidio"]]}, indent=2, ensure_ascii=False)); return
    print(json.dumps({"ready": True, "about": about}), flush=True)
    for line in sys.stdin:
        print(json.dumps([check(t) for t in json.loads(line)]), flush=True)

main()
