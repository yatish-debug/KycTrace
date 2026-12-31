import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import BinaryIO

import networkx as nx
import numpy as np
import pandas as pd


SCHEMA_PATH = Path(__file__).resolve().parent / "config" / "schema_mapping.json"
REQUIRED = ("txn_id", "src_acct", "dst_acct", "amount", "timestamp")
OPTIONAL = ("device_id", "beneficiary_id", "label")
FIELDS = REQUIRED + OPTIONAL
schema_lock = Lock()


def validate_schema(mapping):
    if not isinstance(mapping, dict) or set(mapping) != set(FIELDS):
        raise ValueError(f"Expected schema keys: {', '.join(FIELDS)}")
    if any(not isinstance(name, str) or not name.strip() for name in mapping.values()):
        raise ValueError("Column names must be nonempty strings.")
    if len(set(mapping.values())) != len(mapping):
        raise ValueError("Each field must map to a distinct column.")
    return mapping


def load_schema():
    with schema_lock:
        return validate_schema(json.loads(SCHEMA_PATH.read_text(encoding="utf-8-sig")))


def update_schema(changes):
    with schema_lock:
        current = json.loads(SCHEMA_PATH.read_text(encoding="utf-8-sig"))
        mapping = validate_schema({**current, **changes})
        with NamedTemporaryFile(dir=SCHEMA_PATH.parent, delete=False) as temp:
            path = Path(temp.name)
        try:
            path.write_text(json.dumps(mapping, indent=2) + "\n", encoding="utf-8")
            path.replace(SCHEMA_PATH)
        finally:
            path.unlink(missing_ok=True)
        return mapping


def read_upload(stream: BinaryIO, filename: str) -> pd.DataFrame:
    mapping = load_schema()
    extension = Path(filename).suffix.lower()
    if extension == ".csv":
        try:
            raw = pd.read_csv(stream, dtype=str, keep_default_na=False, encoding="utf-8-sig")
        except pd.errors.EmptyDataError:
            raw = pd.DataFrame()
    elif extension == ".json":
        records = json.load(stream)
        if isinstance(records, dict):
            records = [records]
        if not isinstance(records, list) or not all(isinstance(row, dict) for row in records):
            raise ValueError("Expected a JSON object or an array of transaction objects.")
        raw = pd.DataFrame(records, dtype=object)
    else:
        raise ValueError("Upload a .csv or .json file.")

    missing = [key for key in REQUIRED if mapping[key] not in raw.columns]
    if missing:
        names = [key if mapping[key] == key else f"{key} ({mapping[key]})" for key in missing]
        raise ValueError(
            f"Missing required columns: {', '.join(names)}. "
            f"Actual columns: {', '.join(raw.columns) or '(none)'}"
        )
    if raw.empty:
        raise ValueError("The file contains no transactions.")

    frame = pd.DataFrame({key: raw[name] for key, name in mapping.items() if name in raw})
    for key in FIELDS:
        if key not in frame:
            frame[key] = None
            continue
        if not frame[key].map(pd.api.types.is_scalar).all():
            raise ValueError(f"Expected scalar values in {key}.")
        if key in ("amount", "timestamp"):
            continue
        values = frame[key].astype("string").str.strip()
        empty = values.isna() | values.eq("")
        if key in REQUIRED and empty.any():
            raise ValueError(f"Missing values in {key}.")
        if key == "label":
            values = frame[key]
        frame[key] = values.astype(object).mask(empty, None)

    amounts = pd.to_numeric(frame["amount"], errors="coerce").astype(float)
    if not np.isfinite(amounts).all():
        raise ValueError("Invalid amount. Expected finite numbers.")
    frame["amount"] = amounts
    timestamps = pd.to_datetime(frame["timestamp"], format="mixed", utc=True, errors="coerce")
    if timestamps.isna().any():
        raise ValueError("Invalid or missing timestamp.")
    frame["timestamp"] = timestamps.dt.tz_localize(None)
    return frame.loc[:, list(FIELDS)]


def build_graph(stream: BinaryIO, filename: str):
    frame = read_upload(stream, filename)
    graph = nx.MultiDiGraph()
    relations = set()
    for txn, src, dst, amount, timestamp, device, beneficiary, label in frame.itertuples(
        index=False, name=None
    ):
        if src not in graph:
            graph.add_node(src, node_type="account")
        if dst not in graph:
            graph.add_node(dst, node_type="account")
        graph.add_edge(
            src, dst, edge_type="transfer", txn_id=txn, amount=amount,
            timestamp=timestamp, device_id=device, label=label,
        )
        for kind, identifier, edge_type in (
            ("device", device, "uses_device"),
            ("beneficiary", beneficiary, "has_beneficiary"),
        ):
            node = (kind, identifier)
            if identifier is None or (src, node) in relations:
                continue
            relations.add((src, node))
            graph.add_node(node, node_type=kind, identifier=identifier)
            graph.add_edge(src, node, edge_type=edge_type)

    summary = {
        "total_accounts": int(pd.concat([frame.src_acct, frame.dst_acct]).nunique()),
        "total_devices": int(frame.device_id.nunique()),
        "total_beneficiaries": int(frame.beneficiary_id.nunique()),
        "total_transfers": len(frame),
        "has_labels": bool(frame.label.notna().any()),
        "min_timestamp": frame.timestamp.min().isoformat(),
        "max_timestamp": frame.timestamp.max().isoformat(),
        "filename": filename,
    }
    return graph, frame, summary
