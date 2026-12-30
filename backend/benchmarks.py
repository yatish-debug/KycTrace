from pathlib import PurePosixPath
from threading import Lock
from typing import Literal
from zipfile import BadZipFile, ZipFile

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, UploadFile
from sklearn.metrics import confusion_matrix
from sklearn.tree import DecisionTreeClassifier

router = APIRouter(prefix="/api/benchmarks")
run_lock = Lock()
reports = {}


def read_csv(archive, name, **options):
    matches = [m for m in archive.infolist() if PurePosixPath(m.filename).name == name]
    if len(matches) != 1:
        raise ValueError(f"Expected one {name} in the ZIP.")
    with archive.open(matches[0]) as stream:
        return pd.read_csv(stream, **options)


def paysim(archive):
    files = [name for name in archive.namelist() if name.lower().endswith(".csv")]
    if len(files) != 1:
        raise ValueError("Expected one PaySim transaction CSV.")
    columns = ["step", "amount", "type", "oldbalanceOrg", "oldbalanceDest", "isFraud"]
    blocks = []
    with archive.open(files[0]) as stream:
        for frame in pd.read_csv(stream, usecols=columns, chunksize=200000):
            kind = frame["type"].map({"TRANSFER": 1, "CASH_OUT": 2, "CASH_IN": 3, "DEBIT": 4, "PAYMENT": 5})
            features = np.column_stack((frame.step, frame.isFraud, kind, frame.amount,
                                        frame.oldbalanceOrg, frame.oldbalanceDest,
                                        frame.oldbalanceOrg - frame.amount))
            if not np.isfinite(features).all():
                raise ValueError("Invalid PaySim amounts, transaction types or labels.")
            blocks.append(features.astype("float32"))
    rows = np.concatenate(blocks)
    return rows[:, 0], rows[:, 1], rows[:, 2:], {"Transactions": len(rows)}


def elliptic(archive):
    classes = read_csv(archive, "elliptic_txs_classes.csv", index_col="txId")["class"].astype(str)
    edges = read_csv(archive, "elliptic_txs_edgelist.csv")
    nodes = read_csv(archive, "elliptic_txs_features.csv", header=None, usecols=range(95), index_col=0)
    if (not nodes.index.is_unique or not classes.index.is_unique or
            not nodes.index.sort_values().equals(classes.index.sort_values()) or
            not classes.isin(["1", "2", "unknown"]).all()):
        raise ValueError("Invalid Elliptic node IDs or classes.")
    times = nodes.pop(1)
    if not times.loc[edges.txId1].reset_index(drop=True).equals(times.loc[edges.txId2].reset_index(drop=True)):
        raise ValueError("Expected edges within each Elliptic time step.")
    for key in ["txId1", "txId2"]:
        nodes[key] = edges[key].value_counts().reindex(nodes.index, fill_value=0)
    labels = classes.map({"1": 1, "2": 0}).reindex(nodes.index)
    known = labels.notna()
    return times[known].to_numpy(), labels[known].to_numpy(), nodes[known].to_numpy(), {
        "Transaction nodes": len(nodes), "Edges": len(edges), "Unknown excluded": int((~known).sum())}


def ieee(archive):
    cols = ["TransactionID", "TransactionDT", "TransactionAmt", "ProductCD", "card4", "card6",
            "addr1", "dist1", "C1", "C13", "D1", "isFraud"]
    rows = read_csv(archive, "train_transaction.csv", usecols=cols, index_col="TransactionID")
    identity = read_csv(archive, "train_identity.csv", usecols=["TransactionID", "DeviceType"], index_col="TransactionID")
    rows = rows.join(identity, validate="one_to_one")
    times = rows.pop("TransactionDT").to_numpy()
    labels = rows.pop("isFraud").to_numpy()
    categorical = ["ProductCD", "card4", "card6", "DeviceType"]
    training = times < np.quantile(times, 0.8, method="lower")
    for field in categorical:
        rows[field] = pd.Categorical(rows[field], categories=sorted(rows.loc[training, field].dropna().unique()))
    features = pd.get_dummies(rows, columns=categorical)
    return times, labels, features.fillna(-1).to_numpy(dtype="float32"), {
        "Transactions": len(rows), "With device type": int(rows.DeviceType.count())}


def evaluate(times, labels, features, coverage):
    if not len(times) or not np.isfinite(times).all() or not np.isin(labels, [0, 1]).all():
        raise ValueError("Expected valid time values and binary labels.")
    boundary = int(np.quantile(times, 0.8, method="lower"))
    train = times < boundary
    if len(np.unique(labels[train])) != 2:
        raise ValueError("Need both classes before the chronological split.")
    model = DecisionTreeClassifier(max_depth=10, min_samples_leaf=20, random_state=42)
    model.fit(features[train], labels[train])
    actual = labels[~train]
    predicted = model.predict(features[~train])
    tn, fp, fn, tp = map(int, confusion_matrix(actual, predicted, labels=[0, 1]).ravel())
    return dict(coverage=coverage, train=int(train.sum()), test=len(actual), boundary=boundary,
                train_end=int(times[train].max()), test_start=int(times[~train].min()),
                train_positive=int(labels[train].sum()), test_positive=int(actual.sum()),
                feature_count=int(features.shape[1]),
                tp=tp, fp=fp, tn=tn, fn=fn,
                precision=tp / (tp + fp) if tp + fp else None,
                recall=tp / (tp + fn) if tp + fn else None,
                fpr=fp / (fp + tn) if fp + tn else None)


@router.get("")
def results():
    return reports.copy()


@router.delete("")
def clear():
    if not run_lock.acquire(False):
        raise HTTPException(409, "A benchmark is running.")
    try:
        reports.clear()
        return {}
    finally:
        run_lock.release()


@router.post("/{dataset}")
def run(dataset: Literal["paysim", "elliptic", "ieee"], file: UploadFile):
    if not run_lock.acquire(False):
        raise HTTPException(409, "A benchmark is running. Please wait for it to finish.")
    try:
        reader = {"paysim": paysim, "elliptic": elliptic, "ieee": ieee}[dataset]
        with ZipFile(file.file) as archive:
            if sum(m.file_size for m in archive.infolist()) > 2_000_000_000:
                raise ValueError("Uncompressed archive exceeds 2 GB.")
            report = evaluate(*reader(archive))
        reports[dataset] = dict(report, dataset=dataset, filename=file.filename)
        return reports[dataset]
    except (BadZipFile, ValueError, KeyError, TypeError, RuntimeError, AttributeError, EOFError) as exc:
        raise HTTPException(400, f"Check the {dataset} ZIP. {str(exc)[:180]}") from exc
    finally:
        run_lock.release()
