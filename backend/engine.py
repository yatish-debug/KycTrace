import json
import math
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import timedelta
from itertools import chain
from pathlib import Path
from statistics import median
from tempfile import NamedTemporaryFile

import networkx as nx
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import MinMaxScaler, StandardScaler


THRESHOLDS_PATH = Path(__file__).resolve().parent / "config" / "thresholds.json"
RULES = {"pass_through_ratio", "rapid_hop", "device_sharing", "in_cycle"}
LIMITS = {
    "high_risk_min", "medium_risk_min", "pass_through_ratio_min",
    "rapid_hop_minutes", "dormant_gap_days", "velocity_min_transactions",
    "isolation_forest_contamination", "ml_weight",
    "repeat_share_target", "repeat_volume_multiple",
}


def validate_thresholds(config):
    if not isinstance(config, dict) or set(config) != LIMITS | {"feature_weights"}:
        raise ValueError(f"Expected thresholds: {', '.join(sorted(LIMITS))} and feature_weights.")
    weights = config["feature_weights"]
    if not isinstance(weights, dict) or set(weights) != RULES:
        raise ValueError(f"Expected feature weights: {', '.join(sorted(RULES))}.")
    for key, value in [(k, config[k]) for k in LIMITS] + list(weights.items()):
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
            raise ValueError(f"{key} must be a finite nonnegative number.")
    if not math.isclose(sum(weights.values()), 1):
        raise ValueError("Feature weights must sum to 1.")
    if not config["medium_risk_min"] < config["high_risk_min"] <= 100:
        raise ValueError("Require 0 <= medium_risk_min < high_risk_min <= 100.")
    if config["pass_through_ratio_min"] > 1 or config["ml_weight"] > 1:
        raise ValueError("pass_through_ratio_min and ml_weight cannot exceed 1.")
    if not 0 < config["isolation_forest_contamination"] <= 0.5:
        raise ValueError("isolation_forest_contamination must be in (0, 0.5].")
    if not 0 < config["repeat_share_target"] <= 1 or config["repeat_volume_multiple"] <= 0:
        raise ValueError("repeat_share_target must be in (0, 1] and repeat_volume_multiple must be positive.")
    if not config["rapid_hop_minutes"] or not config["dormant_gap_days"]:
        raise ValueError("Time windows must be positive.")
    if type(config["velocity_min_transactions"]) is not int or config["velocity_min_transactions"] < 2:
        raise ValueError("velocity_min_transactions must be an integer of at least 2.")
    return config


def load_thresholds():
    return validate_thresholds(json.loads(THRESHOLDS_PATH.read_text(encoding="utf-8-sig")))


def merge_thresholds(changes):
    config = load_thresholds()
    if isinstance(changes.get("feature_weights"), dict):
        changes = {**changes, "feature_weights": {**config["feature_weights"], **changes["feature_weights"]}}
    return validate_thresholds({**config, **changes})


def save_thresholds(config):
    payload = json.dumps(validate_thresholds(config), indent=2) + "\n"
    with NamedTemporaryFile(dir=THRESHOLDS_PATH.parent, delete=False) as temp:
        path = Path(temp.name)
    try:
        path.write_text(payload, encoding="utf-8")
        path.replace(THRESHOLDS_PATH)
    finally:
        path.unlink(missing_ok=True)


def cycle_members(network, witnesses=None):
    members = set()
    for component in nx.strongly_connected_components(network):
        if len(component) < 3:
            continue
        outgoing = {n: set(network.successors(n)) & component for n in component}
        ordered = {n: sorted(edges) for n, edges in outgoing.items()}
        incoming = {n: set(network.predecessors(n)) & component for n in component}

        def search(node, path, targets):
            if len(path) >= 3 and node in targets:
                members.update(path)
                if witnesses is not None:
                    witnesses.append(path)
                return True
            if len(path) == 4:
                for end in sorted(outgoing[node] & targets):
                    if end not in path:
                        members.update(path)
                        members.add(end)
                        if witnesses is not None:
                            witnesses.append(path + (end,))
                        return True
                return False
            for other in ordered[node]:
                if other not in path and search(other, path + (other,), targets):
                    return True
            return False

        for root in sorted(component):
            if root not in members:
                search(root, (root,), incoming[root])
    return members


def timing_features(incoming, outgoing, events, config):
    incoming.sort()
    events.sort()
    window = config["rapid_hop_minutes"]
    minute = timedelta(minutes=1)
    gap = timedelta(days=config["dormant_gap_days"])
    interval = timedelta(minutes=window)
    deltas = []
    for time in outgoing:
        index = bisect_left(incoming, time)
        if index:
            deltas.append(float((time - incoming[index - 1]) / minute))
    burst = config["velocity_min_transactions"]
    dormant = any(
        events[i] - events[i - 1] > gap
        and events[i + burst - 1] - events[i] <= interval
        for i in range(1, len(events) - burst + 1)
    )
    return {
        "min_hop_delta_minutes": min(deltas, default=None),
        "rapid_hop_count": sum(delta <= window for delta in deltas),
        "dormant_jump_flag": dormant,
    }


def extract_features(graph, config, witnesses=None):
    accounts = [n for n, data in graph.nodes(data=True) if data["node_type"] == "account"]
    network = nx.DiGraph()
    network.add_nodes_from(accounts)
    incoming, outgoing, events = (defaultdict(list) for _ in range(3))
    devices, users = defaultdict(set), defaultdict(set)
    labels = {}
    for src, dst, edge in graph.edges(data=True):
        if edge["edge_type"] == "uses_device":
            device = graph.nodes[dst]["identifier"]
            devices[src].add(device)
            users[device].add(src)
        if edge["edge_type"] != "transfer":
            continue
        time, amount = edge["timestamp"], edge["amount"]
        incoming[dst].append((src, amount, time))
        outgoing[src].append((dst, amount, time))
        events[src].append(time)
        if src != dst:
            network.add_edge(src, dst)
            events[dst].append(time)
        label = classify_label(edge.get("label"))
        if label is not None:
            for account in (src, dst):
                labels[account] = labels.get(account, False) or label

    cycles = cycle_members(network, witnesses)
    projection = nx.Graph()
    projection.add_nodes_from(accounts)
    projection.add_edges_from(network.edges)
    groups = nx.community.louvain_communities(projection, seed=0)
    communities = {n: (i, len(group)) for i, group in enumerate(groups) for n in group}
    features = {}
    for account in accounts:
        credits, debits = incoming[account], outgoing[account]
        total_in = math.fsum(amount for _, amount, _ in credits)
        total_out = math.fsum(amount for _, amount, _ in debits)
        senders = Counter(n for n, _, _ in credits if n != account)
        recipients = Counter(n for n, _, _ in debits if n != account)
        partners = senders + recipients
        repeated = {other for other, count in partners.items() if count > 1}
        repeat_volume = math.fsum(
            amount for other, amount, _ in chain(credits, debits) if other in repeated
        )
        shared = sorted(d for d in devices[account] if len(users[d]) > 1)
        if len(shared) == 1:
            peer_count = len(users[shared[0]]) - 1
        else:
            peer_count = len(set().union(*(users[d] for d in shared)) - {account})
        group, size = communities[account]
        features[account] = {
            "total_in": total_in,
            "total_out": total_out,
            "txn_count_in": len(credits),
            "txn_count_out": len(debits),
            "pass_through_ratio": total_out / total_in if total_in else 0.0,
            "net_retention_ratio": abs(total_in - total_out) / max(total_in, total_out, 1),
            "device_count": len(devices[account]),
            "shared_device_count": peer_count,
            "shared_device_ids": shared,
            "unique_counterparties_in": len(senders),
            "unique_counterparties_out": len(recipients),
            "repeat_counterparty_ratio": len(repeated) / max(len(partners), 1),
            "repeat_volume": repeat_volume,
            "community_id": group,
            "community_size": size,
            "fan_in_count": len(senders),
            "fan_out_count": len(recipients),
            "in_cycle": account in cycles,
            **timing_features([t for _, _, t in credits], [t for _, _, t in debits], events[account], config),
        }
    volumes = {n: f["total_in"] + f["total_out"] for n, f in features.items()}
    center = median(volumes.values()) if volumes else None
    for account, volume in volumes.items():
        features[account]["volume_spike_ratio"] = volume / center if center else None
        features[account]["repeat_volume_ratio"] = (
            features[account]["repeat_volume"] / center if center and center > 0 else None
        )
    return features, labels


def classify_label(value):
    if pd.isna(value):
        return None
    text = str(value).strip().casefold()
    if text in {"", "none", "null", "nan", "na", "n/a", "unlabeled", "unknown"}:
        return None
    if text in {"benign", "negative", "false", "normal", "safe", "legitimate", "legit",
                "clean", "no", "non-mule", "non_mule", "not mule", "non-fraud", "genuine"}:
        return False
    try:
        return {0: False, 1: True}.get(float(text))
    except ValueError:
        return True if text in {"true", "yes", "positive", "mule", "fraud", "fraudulent", "illicit"} else None


def evaluate(accounts, labels):
    if not labels:
        return {
            "precision": None, "recall": None, "fpr": None, "confusion_matrix": None,
            "message": "Ground-truth labels not present in uploaded dataset.",
        }
    counts = Counter((truth, accounts[key]["flagged"]) for key, truth in labels.items())
    tp, fp = counts[True, True], counts[False, True]
    tn, fn = counts[False, False], counts[True, False]
    return {
        "precision": tp / (tp + fp) if tp + fp else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "fpr": fp / (fp + tn) if fp + tn else None,
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
    }


def anomaly_scores(features, config, reference=None):
    training = features if reference is None else reference
    if len(training) < 10:
        return {}
    excluded = {"community_id", "shared_device_ids", "fan_in_count", "fan_out_count",
                "repeat_volume", "repeat_volume_ratio"}
    columns = [key for key in next(iter(features.values())) if key not in excluded]
    matrix = np.array([[row[k] for k in columns] for row in training.values()], dtype=float)
    keep = ~np.isnan(matrix).all(axis=0)
    matrix = matrix[:, keep]
    medians = np.nanmedian(matrix, axis=0)
    scaler = StandardScaler()
    scaled = scaler.fit_transform(np.where(np.isnan(matrix), medians, matrix))
    model = IsolationForest(contamination=config["isolation_forest_contamination"], random_state=0)
    model.fit(scaled)
    raw = -model.score_samples(scaled)
    normalizer = MinMaxScaler(feature_range=(0, 100), clip=True).fit(raw[:, None])
    if reference is not None:
        test = np.array([[row[k] for k in columns] for row in features.values()], dtype=float)[:, keep]
        raw = -model.score_samples(scaler.transform(np.where(np.isnan(test), medians, test)))
    normalized = normalizer.transform(raw[:, None])
    return dict(zip(features, normalized.ravel().tolist()))


def weighted_points(row, config):
    ratio = row["pass_through_ratio"]
    signals = {
        "pass_through_ratio": min(1, ratio) if ratio >= config["pass_through_ratio_min"] else 0,
        "rapid_hop": row["rapid_hop_count"] > 0,
        "device_sharing": row["shared_device_count"] > 0,
        "in_cycle": row["in_cycle"],
    }
    return {key: 100 * weight * signals[key] for key, weight in config["feature_weights"].items()}


def repeat_activity_score(row, config):
    volume = row["repeat_volume_ratio"]
    if volume is None or volume <= 0:
        return 0.0
    share_strength = min(1.0, row["repeat_counterparty_ratio"] / config["repeat_share_target"])
    volume_strength = min(1.0, volume / config["repeat_volume_multiple"])
    return 100 * share_strength * volume_strength


def rule_points(row, config):
    points = weighted_points(row, config)
    repeat = repeat_activity_score(row, config)
    if repeat > math.fsum(points.values()):
        return {**dict.fromkeys(points, 0.0), "repeat_activity": repeat}
    return {**points, "repeat_activity": 0.0}


def rule_explanations(row, points, config):
    signals = {}
    if points["repeat_activity"]:
        signals["repeat_activity"] = (
            f"The account transacted more than once with {row['repeat_counterparty_ratio']:.1%} "
            f"of its counterparties. Those transfers totaled {row['repeat_volume']:,.2f}, "
            f"or {row['repeat_volume_ratio']:.2f} times the median account volume. "
            f"The repeat activity score of {points['repeat_activity']:.2f} exceeded the "
            f"other rules' combined score of {math.fsum(weighted_points(row, config).values()):.2f}. "
            "Only the higher score counted. Check whether recurring payments explain the pattern."
        )
    if row["total_in"]:
        flow = f"Outflows were {row['pass_through_ratio']:.2%} of inflows"
    else:
        flow = f"Total inflows were {row['total_in']:g}, so the pass-through rule had no inflow to compare"
    signals["pass_through_ratio"] = (
        f"{flow}. The pass-through rule starts at {config['pass_through_ratio_min']:.2%} "
        f"and contributed {points['pass_through_ratio']:.2f} points."
    )
    delta = row["min_hop_delta_minutes"]
    signals["rapid_hop"] = (
        f"Of {row['txn_count_out']} outgoing transfers, "
        f"{row['rapid_hop_count']} followed an incoming transfer within {config['rapid_hop_minutes']:g} "
        f"minutes ({points['rapid_hop']:.2f} points). There were {row['fan_out_count']} distinct other recipients."
        + (f" The shortest delay was {delta:.4g} minutes." if delta is not None else "")
    )
    shared = row["shared_device_ids"]
    if row["device_count"]:
        signals["device_sharing"] = (
            f"{len(shared)} of {row['device_count']} recorded devices were shared with "
            f"{row['shared_device_count']} other accounts ({points['device_sharing']:.2f} points)."
            + (f" Shared IDs include {', '.join(map(str, shared[:5]))}." if shared else "")
        )
    else:
        signals["device_sharing"] = (
            f"Device IDs were available for {row['device_count']} devices on this account. "
            f"Sharing could not be assessed ({points['device_sharing']:.2f} points)."
        )
    membership = "appeared" if row["in_cycle"] else "did not appear"
    signals["in_cycle"] = (
        f"The account {membership} in a transfer cycle of 3 to 5 accounts "
        f"({points['in_cycle']:.2f} points)."
    )
    return signals


def protective_factors(row, score, config):
    factors = []
    if row["total_in"] > 0 and row["pass_through_ratio"] < config["pass_through_ratio_min"]:
        factors.append(f"outflows below the {config['pass_through_ratio_min']:.2%} pass-through threshold")
    if not row["rapid_hop_count"] and row["txn_count_in"] and row["txn_count_out"]:
        factors.append(f"no onward transfers within {config['rapid_hop_minutes']:g} minutes")
    if row["device_count"] and not row["shared_device_count"]:
        factors.append(f"no sharing across {row['device_count']} recorded devices")
    if not row["in_cycle"]:
        factors.append(f"no short cycle among the account's {row['fan_in_count']} senders and {row['fan_out_count']} recipients")
    gap = config["high_risk_min"] - score
    rationale = f"The account was not flagged because its score was {gap:g} points below the High cutoff."
    if factors:
        rationale += " Observations that added no rule points include " + ", ".join(factors) + "."
    return rationale


def final_score(rule, ml, config):
    weight = config["ml_weight"]
    combined = rule if ml is None else (1 - weight) * rule + weight * ml
    return round(min(100.0, max(0.0, combined)), 1)


def analyze_graph(graph, config=None, reference=None):
    config = load_thresholds() if config is None else validate_thresholds(config)
    paths = []
    features, labels = extract_features(graph, config, paths)
    anomalies = anomaly_scores(features, config, reference)
    accounts = {}
    for key, row in features.items():
        points = rule_points(row, config)
        rule = math.fsum(points.values())
        ml = anomalies.get(key)
        weight = config["ml_weight"]
        score = final_score(rule, ml, config)
        if score >= config["high_risk_min"]:
            severity = "High"
        elif score >= config["medium_risk_min"]:
            severity = "Medium"
        else:
            severity = "Safe"
        signals = rule_explanations(row, points, config)
        protective = [] if severity == "High" else [protective_factors(row, score, config)]
        summary = protective[0] if protective else (
            f"The score of {score:.1f} met or exceeded the flagging threshold of {config['high_risk_min']:g}."
        )
        reasons = [summary, *signals.values()]
        strongest = max(points, key=points.get)
        top_reason = signals[strongest] if points[strongest] else reasons[0]
        if ml is not None:
            reasons.append(
                f"The rule score of {rule:.2f} carried {1 - weight:.1%} of the score "
                f"and the anomaly score of {ml:.2f} carried {weight:.1%}."
            )
        accounts[key] = {
            "features": row, "rule_points": points, "rule_score": rule, "ml_score": ml,
            "final_score": score, "severity": severity, "flagged": severity == "High",
            "reasons": reasons, "protective_reasons": protective, "top_reason": top_reason,
        }
    return {"accounts": accounts, "metrics": evaluate(accounts, labels), "cycle_paths": paths}
