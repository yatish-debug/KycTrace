from pathlib import Path
from threading import Lock
from typing import Literal
from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse

if __package__:
    from . import engine, exporter
    from .graph_builder import build_graph, load_schema, update_schema
else:
    import engine
    import exporter
    from graph_builder import build_graph, load_schema, update_schema

app = FastAPI(title="KycTrace | FZ-2: MuleTrace India", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
    expose_headers=["Content-Disposition"],
)

state_lock = Lock()
analysis_lock = Lock()
app_state = dict.fromkeys(("graph", "dataframe", "summary", "results"))
SWAGGER = Path(__file__).resolve().parents[1] / "frontend" / "node_modules" / "swagger-ui-dist"


@app.get("/docs", include_in_schema=False)
def swagger_docs():
    return get_swagger_ui_html(
        openapi_url=app.openapi_url,
        title=f"{app.title} - Swagger UI",
        swagger_js_url="/docs/swagger-ui-bundle.js",
        swagger_css_url="/docs/swagger-ui.css",
        swagger_favicon_url="/docs/favicon-32x32.png",
        swagger_ui_parameters={"validatorUrl": None},
    )


@app.get("/docs/{asset}", include_in_schema=False)
def swagger_asset(asset: Literal["swagger-ui-bundle.js", "swagger-ui.css", "favicon-32x32.png"]):
    return FileResponse(SWAGGER / asset)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/graph/status")
def graph_status():
    with state_lock:
        summary = app_state["summary"]
    if summary is None:
        return {"loaded": False}
    return {"loaded": True, "summary": summary}


@app.get("/api/config/schema")
def get_schema():
    return load_schema()


@app.post("/api/config/schema")
def save_schema(changes: dict[str, str]):
    try:
        return update_schema(changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/config/thresholds")
def get_thresholds():
    with state_lock:
        return engine.load_thresholds()


@app.post("/api/config/thresholds")
def update_thresholds(changes: dict):
    try:
        with analysis_lock:
            config = engine.merge_thresholds(changes)
            graph = app_state["graph"]
            results = engine.analyze_graph(graph, config) if graph is not None else None
            with state_lock:
                engine.save_thresholds(config)
                app_state["results"] = results
            return config
    except (ValueError, OverflowError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/graph/upload")
def upload_graph(file: UploadFile):
    try:
        graph, dataframe, summary = build_graph(file.file, file.filename or "")
        with analysis_lock:
            results = engine.analyze_graph(graph)
            with state_lock:
                app_state.update(graph=graph, dataframe=dataframe, summary=summary, results=results)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return summary


@app.delete("/api/graph/clear")
def clear_graph():
    with analysis_lock, state_lock:
        app_state.update(dict.fromkeys(app_state))
    return {"loaded": False}


def dataset():
    with state_lock:
        if app_state["graph"] is None:
            raise HTTPException(404, "No dataset loaded. Please upload a transaction graph first.")
        return app_state["graph"], app_state["results"], app_state["summary"]


def account_dataset(account_id: str, state=Depends(dataset)):
    if account_id not in state[1]["accounts"]:
        raise HTTPException(404, "Account not found in the loaded dataset.")
    return state


def account_summary(graph, account_id, result):
    features = result["features"]
    return {
        "account_id": account_id,
        "risk_score": result["final_score"],
        "severity": result["severity"],
        "flagged": result["flagged"],
        "total_in": features["total_in"],
        "total_out": features["total_out"],
        "txn_count": features["txn_count_in"] + features["txn_count_out"] - graph.number_of_edges(account_id, account_id),
        "shared_device_count": features["shared_device_count"],
        "top_reason": result["top_reason"],
        "disclaimer": exporter.RISK_DISCLAIMER,
    }


@app.get("/api/alerts")
def alerts(
    severity: str = "", search: str = "", flagged_only: bool | Literal[""] = False,
    state=Depends(dataset),
):
    graph, results, _ = state
    severity = severity.strip().casefold()
    search = search.strip().casefold()
    rows = [
        account_summary(graph, key, result)
        for key, result in results["accounts"].items()
        if (not flagged_only or result["flagged"])
        and (not severity or result["severity"].casefold() == severity)
        and search in key.casefold()
    ]
    return sorted(rows, key=lambda row: (-row["risk_score"], row["account_id"]))


def detail_for(account_id, state):
    graph, results, _ = state
    accounts = results["accounts"]
    result = accounts[account_id]
    neighbors = set(graph.predecessors(account_id)) | set(graph.successors(account_id))
    return {
        **account_summary(graph, account_id, result),
        "features": result["features"],
        "rule_points": result["rule_points"],
        "rule_score": result["rule_score"],
        "ml_score": result["ml_score"],
        "reasons": result["reasons"],
        "protective_reasons": result["protective_reasons"],
        "counterparties": sorted(n for n in neighbors if n in accounts and n != account_id),
    }


@app.get("/api/accounts/{account_id}/detail")
def account_detail(account_id: str, state=Depends(account_dataset)):
    return detail_for(account_id, state)


@app.get("/api/accounts/{account_id}/subgraph")
def account_subgraph(account_id: str, hops: int = Query(1, ge=1), state=Depends(account_dataset)):
    graph, results, _ = state
    return exporter.cytoscape_elements(graph, results["accounts"], account_id, hops)


@app.get("/api/accounts/{account_id}/replay")
def account_replay(account_id: str, state=Depends(account_dataset)):
    return exporter.replay_events(state[0], account_id)


@app.get("/api/metrics")
def metrics(state=Depends(dataset)):
    _, results, _ = state
    accounts = results["accounts"].values()
    evaluation = results["metrics"]
    return {
        **evaluation,
        "total_flagged": sum(row["flagged"] for row in accounts),
        "total_medium": sum(row["severity"] == "Medium" for row in accounts),
        "total_safe": sum(row["severity"] == "Safe" for row in accounts),
        "has_labels": evaluation["confusion_matrix"] is not None,
    }


def download(content, account_id, extension, media_type):
    filename = quote(f"kyctrace-{account_id}.{extension}", safe="")
    return Response(content, media_type=media_type, headers={
        "Content-Disposition": f"attachment; filename=\"kyctrace.{extension}\"; filename*=UTF-8''{filename}",
        "Cache-Control": "no-store",
    })


@app.get("/api/accounts/{account_id}/export/brief")
def export_brief(account_id: str, state=Depends(account_dataset)):
    graph, _, summary = state
    brief = exporter.generate_case_brief_md(
        detail_for(account_id, state), exporter.replay_events(graph, account_id), summary
    )
    return download(brief, account_id, "md", "text/markdown")


@app.get("/api/accounts/{account_id}/export/graph")
def export_graph(
    account_id: str, fmt: str = Query("graphml", alias="format"),
    hops: int = Query(2, ge=1), state=Depends(account_dataset),
):
    fmt = fmt.lower()
    types = {"graphml": "application/graphml+xml", "gexf": "application/gexf+xml"}
    if fmt not in types:
        raise HTTPException(400, "Supported graph formats are graphml and gexf.")
    content = exporter.export_subgraph_bytes(state[0], account_id, fmt, hops)
    return download(content, account_id, fmt, types[fmt])
