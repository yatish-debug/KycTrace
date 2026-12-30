import html
import json
import re
from datetime import date, datetime
from io import BytesIO

import networkx as nx


RISK_DISCLAIMER = "Potential risk indicator for human review only — not proof of wrongdoing."


def neighborhood(graph, account_id, hops=2):
    distances = nx.single_source_shortest_path_length(
        graph.to_undirected(as_view=True), account_id, cutoff=hops
    )
    return graph.subgraph(distances)


def node_ids(subgraph):
    ids = {n: str(n) for n, data in subgraph.nodes(data=True) if data["node_type"] == "account"}
    used = set(ids.values())
    for n, data in subgraph.nodes(data=True):
        if n in ids:
            continue
        identifier = f"{data['node_type']}:{data['identifier']}"
        while identifier in used:
            identifier = "_" + identifier
        ids[n] = identifier
        used.add(identifier)
    return ids


def replay_events(graph, account_id):
    trail = neighborhood(graph, account_id)
    events = [
        {
            "txn_id": data["txn_id"], "source": src, "target": dst,
            "amount": data["amount"], "timestamp": data["timestamp"].isoformat(),
        }
        for src, dst, data in trail.edges(data=True) if data["edge_type"] == "transfer"
    ]
    events.sort(key=lambda e: (e["timestamp"], e["txn_id"], e["source"], e["target"]))
    for index, event in enumerate(events):
        event["step_index"] = index
    return events


def cytoscape_elements(graph, accounts, account_id, hops):
    subgraph = neighborhood(graph, account_id, hops)
    ids = node_ids(subgraph)
    used = set(ids.values())
    nodes, edges = [], []
    for node, attrs in subgraph.nodes(data=True):
        data = {**attrs, "id": ids[node], "label": attrs.get("identifier", ids[node])}
        if node in accounts:
            result = accounts[node]
            data.update(risk_score=result["final_score"], severity=result["severity"], flagged=result["flagged"])
        elif attrs["node_type"] == "device":
            data["shared"] = len(graph.pred[node]) > 1
        nodes.append({"data": data})
    for index, (src, dst, attrs) in enumerate(subgraph.edges(data=True)):
        edge_id = f"edge:{index}"
        while edge_id in used:
            edge_id = "_" + edge_id
        data = {
            "id": edge_id, "source": ids[src], "target": ids[dst],
            "edge_type": attrs["edge_type"], "is_suspicious": False,
        }
        if attrs["edge_type"] == "transfer":
            data.update(
                txn_id=attrs["txn_id"], amount=attrs["amount"], timestamp=attrs["timestamp"].isoformat(),
                is_suspicious=accounts[src]["flagged"] or accounts[dst]["flagged"],
            )
        edges.append({"data": data})
    return {"elements": {"nodes": nodes, "edges": edges}}


def xml_attributes(data):
    result = {}
    for key, value in data.items():
        if value is None:
            continue
        if isinstance(value, (date, datetime)):
            value = value.isoformat()
        elif isinstance(value, (list, dict, tuple)):
            value = json.dumps(value, default=str, ensure_ascii=False)
        elif type(value) not in (bool, int, float, str) or key == "label":
            value = str(value)
        result[key] = value
    return result


def export_subgraph_bytes(graph, account_id, fmt, hops=2):
    fmt = fmt.lower()
    if fmt not in {"graphml", "gexf"}:
        raise ValueError("Supported graph formats are graphml and gexf.")
    subgraph = neighborhood(graph, account_id, hops)
    ids = node_ids(subgraph)
    output = nx.MultiDiGraph()
    for node, attrs in subgraph.nodes(data=True):
        output.add_node(ids[node], **xml_attributes(attrs))
    for index, (src, dst, attrs) in enumerate(subgraph.edges(data=True)):
        output.add_edge(ids[src], ids[dst], key=index, **xml_attributes(attrs))
    buffer = BytesIO()
    if fmt == "graphml":
        nx.write_graphml_xml(output, buffer, prettyprint=False)
    else:
        nx.write_gexf(output, buffer, prettyprint=False)
    return buffer.getvalue()


def markdown(value):
    text = html.escape(" ".join(str(value).splitlines()), quote=False)
    return re.sub(r"([\\|`*_{}\[\]()#!~])", r"\\\1", text)


def generate_case_brief_md(account_detail, replay_events, graph_summary):
    detail = account_detail
    features = detail["features"]
    ml = detail["ml_score"]
    ml_text = f"{ml:.2f}/100" if ml is not None else "Not used for fewer than ten accounts"
    lines = [
        f"# Investigator brief for account {markdown(detail['account_id'])}",
        "",
        f"> {RISK_DISCLAIMER}",
        "",
        "## Account summary",
        "",
        f"- Source file — {markdown(graph_summary['filename'])}",
        f"- Upload period (UTC) — {graph_summary['min_timestamp']} to {graph_summary['max_timestamp']}",
        f"- Incoming — {features['txn_count_in']} transfers totaling {features['total_in']:,}",
        f"- Outgoing — {features['txn_count_out']} transfers totaling {features['total_out']:,}",
        "",
        "## Risk score breakdown",
        "",
        f"- Risk score — {detail['risk_score']:.1f}/100 ({detail['severity']})",
        f"- Rule score — {detail['rule_score']:.2f}/100",
        f"- Isolation Forest score — {ml_text}",
        "",
        "## Observed signals",
        "",
    ]
    protective = detail["protective_reasons"]
    lines.extend(f"- {markdown(reason)}" for reason in detail["reasons"] if reason not in protective)
    lines.extend(["", "## Protective rationale", ""])
    lines.extend(f"- {markdown(reason)}" for reason in protective)
    if not protective:
        lines.append("Review legitimate explanations with the account holder and document contrary evidence.")
    lines.extend(["", "## Connected entities", ""])
    for title, values in (
        ("Shared device IDs", features["shared_device_ids"]),
        ("Direct counterparties", detail["counterparties"]),
    ):
        entries = ", ".join(markdown(value) for value in values)
        lines.append(f"- {title} — {entries or 'None observed in this upload'}")
    lines.extend([
        "",
        "## Two-hop transaction timeline",
        "",
        "The trail includes transfers between neighboring accounts. Amounts use the uploaded units.",
        "",
        "| Step | Timestamp (UTC) | Transaction ID | Source | Target | Amount |",
        "| ---: | --- | --- | --- | --- | ---: |",
    ])
    for event in sorted(replay_events, key=lambda item: item["timestamp"]):
        cells = [event[k] for k in ("step_index", "timestamp", "txn_id", "source", "target", "amount")]
        lines.append("| " + " | ".join(map(markdown, cells)) + " |")
    lines.extend([
        "",
        "## Recommended human review",
        "",
        "1. Verify transaction IDs, timing and amounts against bank records. Check the customer profile, expected activity and possible legitimate uses of shared devices.",
        "2. Record supporting and contrary evidence. Escalate concerns for independent approval under bank policy. A score alone cannot authorize a debit hold.",
        "3. If a hold is authorized, record its scope and grounds. Follow the applicable notice and response deadlines. Explain the removal process and provide a contact for grievances.",
        "4. Review the customer's evidence promptly. Document the decision and notify the customer. Track any required police referral, enhanced due diligence, official directions and release deadlines.",
        "",
        "Confirm the bank's implementation date and applicable policy. See the [RBI commercial bank KYC amendment of 27 November 2026, paragraphs 50 and 68](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=13763&Mode=0).",
        "",
        "> Decision-support only — not proof of wrongdoing",
        "",
    ])
    return "\n".join(lines)
