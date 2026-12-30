from collections import Counter, defaultdict, deque
from decimal import Decimal
from itertools import groupby
from uuid import uuid4

import networkx as nx

if __package__:
    from .engine import cycle_members
else:
    from engine import cycle_members


def transfers(graph):
    for src, dst, edge in graph.edges(data=True):
        if edge["edge_type"] == "transfer":
            yield src, dst, edge


def label_key(value):
    return "" if value is None else str(value).strip().casefold()


def validate(graph, summary, reference=None):
    labels = Counter()
    ids = Counter()
    invalid = 0
    for src, dst, edge in transfers(graph):
        labels[label_key(edge["label"])] += 1
        ids[edge["txn_id"]] += 1
        invalid += edge["amount"] <= 0
    if len(labels) > 100:
        raise ValueError("More than 100 label classes. Check the label mapping.")
    report = dict(summary, labels=labels, duplicates=sum(ids.values()) - len(ids),
                  nonpositive=invalid, missing_labels=labels[""])
    if reference is not None:
        report["overlap"] = sum(e["txn_id"] in ids for _, _, e in transfers(reference))
        report["shared_accounts"] = sum(isinstance(node, str) and node in graph for node in reference)
    return report


def ground_truth(graph, mapping):
    labels = {}
    for src, dst, edge in transfers(graph):
        key = label_key(edge["label"])
        if not key:
            continue
        role = mapping.get(key)
        if role == "ignore":
            continue
        if role not in ("source", "destination", "both", "negative", "source_negative", "destination_negative"):
            raise ValueError(f"Select how to interpret label {key}.")
        for account, side in ((src, "source"), (dst, "destination")):
            if role in ("both", side):
                labels[account] = True
            elif role in ("negative", side + "_negative"):
                labels.setdefault(account, False)
    return labels


def prepare(graph, results, previous=None):
    results["cases"] = previous["cases"] if previous else {}
    results["session"] = previous["session"] if previous else uuid4().hex
    results["mapping"] = previous["mapping"] if previous else None
    network = nx.DiGraph()
    for src, dst, edge in transfers(graph):
        if src != dst:
            network.add_edge(src, dst)
    groups = []
    accounts = results["accounts"]
    shared = defaultdict(list)
    for node, data in graph.nodes(data=True):
        if data["node_type"] == "beneficiary" and graph.in_degree(node) > 1:
            for account in graph.predecessors(node):
                shared[account].append(data["identifier"])
    results["shared"] = shared
    paths = []
    cycle_members(network, paths)
    for path in paths:
        members = set(path)
        ordered = sorted(members, key=lambda k: (-accounts[k]["final_score"], k))
        entities = Counter()
        volume = Decimal(0)
        count = 0
        for src in ordered:
            for _, dst, e in graph.out_edges(src, data=True):
                if e["edge_type"] != "transfer":
                    entities[dst] += 1
                elif dst in members and dst != src:
                    volume += Decimal(str(e["amount"]))
                    count += 1
        groups.append(dict(members=list(path), flagged=sum(accounts[k]["flagged"] for k in members),
                           mean=round(sum(accounts[k]["final_score"] for k in ordered) / len(ordered), 2),
                           volume=float(volume), transfers=count,
                           devices=sorted(k[1] for k, v in entities.items() if v > 1 and k[0] == "device"),
                           beneficiaries=sorted(k[1] for k, v in entities.items() if v > 1 and k[0] == "beneficiary")))
    results["groups"] = sorted(groups, key=lambda g: (-g["flagged"], -g["mean"], -g["volume"]))
    return results


def trace(graph, account, seed, hops):
    events = sorted(((e["timestamp"], e["txn_id"], src, dst, Decimal(str(e["amount"])))
                     for src, dst, e in transfers(graph) if src != dst and e["amount"] > 0))
    incoming = [dict(txn_id=k, source=s, amount=float(v), timestamp=t.isoformat())
                for t, k, s, d, v in events if d == account]
    if not incoming:
        return dict(incoming=[], links=[])
    if len({e[1] for e in events}) != len(events):
        raise ValueError("Tracing requires unique transaction IDs.")
    seed = seed if seed is not None else incoming[0]["txn_id"]
    if not any(row["txn_id"] == seed for row in incoming):
        raise ValueError("Choose an incoming transfer to this account.")
    queues = defaultdict(deque)
    links = []
    for stamp, batch in groupby(events, key=lambda e: e[0]):
        pending = []
        for _, key, src, dst, amount in batch:
            if key == seed:
                links.append(dict(source=src, target=dst, txn_id=key, step=0,
                                  timestamp=stamp.isoformat(), attributed=float(amount), amount=float(amount)))
                pending.append((dst, amount, 1))
                continue
            remaining = amount
            allocations = Counter()
            while remaining and queues[src]:
                balance, step = queues[src][0]
                used = min(remaining, balance)
                remaining -= used
                queues[src][0][0] -= used
                if not queues[src][0][0]:
                    queues[src].popleft()
                if step and step <= hops:
                    allocations[step] += used
            for step, value in allocations.items():
                links.append(dict(source=src, target=dst, txn_id=key, step=step,
                                  timestamp=stamp.isoformat(), attributed=float(value), amount=float(amount)))
                pending.append((dst, value, step + 1))
            untracked = amount - sum(allocations.values())
            if untracked:
                pending.append((dst, untracked, 0))
        for dst, value, step in pending:
            queues[dst].append([value, step])
    return dict(incoming=incoming, seed=seed, links=links)
