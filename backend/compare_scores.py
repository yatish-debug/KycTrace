import argparse
import json
import math
from pathlib import Path

from sklearn.model_selection import train_test_split

if __package__:
    from . import engine, graph_builder
else:
    import engine
    import graph_builder


def compare(path):
    with path.open("rb") as stream:
        graph, _, summary = graph_builder.build_graph(stream, path.name)
    config = engine.load_thresholds()
    features, labels = engine.extract_features(graph, config)
    keys = sorted(labels)
    if len(keys) < 7 or min(sum(labels.values()), len(keys) - sum(labels.values())) < 2:
        raise ValueError("A stratified comparison needs more labeled accounts from both classes.")
    train, test = train_test_split(
        keys, test_size=0.30, random_state=42, stratify=[labels[k] for k in keys]
    )
    anomalies = engine.anomaly_scores(features, config)
    report = {"dataset": summary, "thresholds": config}
    for name, group in (("tuning", train), ("held_out", test), ("all", keys)):
        truth = {key: labels[key] for key in group}
        report[name] = {"accounts": len(group)}
        for method, scorer in (("before", engine.weighted_points), ("after", engine.rule_points)):
            accounts = {}
            for key in group:
                points = scorer(features[key], config)
                score = engine.final_score(math.fsum(points.values()), anomalies.get(key), config)
                accounts[key] = {"flagged": score >= config["high_risk_min"]}
            report[name][method] = engine.evaluate(accounts, truth)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Compare the weighted baseline and repeat activity rule.")
    parser.add_argument("file", type=Path)
    print(json.dumps(compare(parser.parse_args().file), indent=2))
