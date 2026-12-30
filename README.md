# KycTrace — FZ-2 MuleTrace India

**TEAM SHOLEY** · Prototype for the Incursion Hackathon 2027

[Download the Hinglish user manual (PDF)](output/pdf/KycTrace-User-Manual-Hinglish.pdf)

KycTrace helps analysts review transaction patterns, investigate connected accounts and document case findings. FastAPI and NetworkX build and score a directed graph from an uploaded file. React and Cytoscape display the risk queue, neighborhood, transfer timeline and explanations.

> Potential risk indicator for human review only — not proof of wrongdoing.
>
> Reference benchmarks (PaySim, Elliptic, IEEE-CIS) are for method validation only — not real Indian UPI records.

The application starts empty and uses no database. One backend process holds one active dataset shared by all connected tabs. **Clear**, a replacement upload or a backend restart discards the previous analysis. Schema and threshold settings persist on disk. Downloaded reports may contain sensitive identifiers and remain on your computer after clearing the graph.

## Local setup on Windows

### 1. Check prerequisites

Install Python with pip and Node.js with npm. The bundled Vite version accepts Node.js 20.19 or later in the 20.x series, or 22.12 and newer. This workspace uses Python 3.15.2, Node.js 26.13.0 and npm 11.20.0.

Open the project folder in PowerShell. Run each command block from the folder containing `backend`, `frontend` and this README.

```powershell
python --version
python -m pip --version
node --version
npm.cmd --version
```

### 2. Install dependencies once

The initial installation requires access to the package registries. Run both installs even if you only plan to use Swagger UI, because the frontend package provides its local assets. After installation, KycTrace can run offline without a database, API keys or an environment file.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
```

The commands below use the virtual environment's Python executable directly. You can skip activation. On subsequent launches, start at step 3.

### 3. Start FastAPI in terminal 1

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --reload --reload-dir backend --host 127.0.0.1 --port 8000
```

Leave this terminal running. Open [API health](http://127.0.0.1:8000/api/health) and check for `{"status":"ok"}`. The [interactive API documentation](http://127.0.0.1:8000/docs) is available on the same server.

### 4. Start Vite in terminal 2

Open a second PowerShell terminal in the project root. Keep both terminals running while using the console.

```powershell
npm.cmd --prefix frontend run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

### 5. Open the console

Open [KycTrace](http://127.0.0.1:5173/). On a fresh backend, the upload area appears and the metrics bar shows dashes. [Graph status](http://127.0.0.1:8000/api/graph/status) reports `{"loaded":false}` until the first successful upload.

Press Ctrl+C in each terminal to stop the servers. Restarting FastAPI or editing backend Python files while auto-reload is enabled clears the in-memory dataset.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Python or npm command is missing | Install the missing runtime, reopen PowerShell and repeat step 1. |
| Port 8000 or 5173 is in use | Check the links above for an existing KycTrace session. Stop any duplicate instance before starting another. |
| The console cannot reach FastAPI | Check API health and the backend terminal. If you changed the backend port, set `VITE_API_URL` to the matching origin without `/api` and restart Vite. |
| Swagger UI is blank | Stop Vite, run `npm.cmd --prefix frontend ci` from the project root, then restart Vite and refresh the docs. |

For an optional production build, run `npm.cmd --prefix frontend run build`. Vite writes the frontend bundle to `frontend/dist/`. The API must still run separately.

## Upload your transactions

1. Prepare a UTF-8 CSV with a header row or a JSON array of transaction objects. A single JSON object also works. Keep identifiers as strings to preserve leading zeros.
2. Open **Schema**. Match the field names to your file's exact headers and save. Alternatively, edit the values in `backend/config/schema_mapping.json`. Keep all eight keys and give each a unique, nonempty header. Leave optional mappings in place when those columns are absent.
3. Drop the file onto the upload card or select **Upload Dataset**. You can select a file from any local folder. Keep `data/` empty except for `.gitkeep`.
4. If validation fails, compare the missing and actual column names in the error message. Correct the mapping or source file and upload again. Schema changes apply on the next upload.

| Field | Configured header | Meaning |
| --- | --- | --- |
| `txn_id` | `transaction_id` | Transaction identifier |
| `src_acct` | `source_account_id` | Sending account |
| `dst_acct` | `destination_account_id` | Receiving account |
| `amount` | `amount` | Finite numeric value in consistent units |
| `timestamp` | `timestamp` | Date and time, preferably ISO 8601 with timezone |
| `device_id` | `device_id` | Optional device used by the sender |
| `beneficiary_id` | `beneficiary_id` | Optional beneficiary linked to the sender |
| `label` | `label` | Optional ground truth, such as 1 for positive and 0 for benign |

The importer includes every row. Filter failed transactions and normalize currencies before upload when appropriate. Without usable labels the evaluation rates display **N/A**.

## Investigate and export

- Search by account ID or filter by severity. Select a queue row or an account node to open its explanation. **Fit** restores the graph view.
- **Time replay** follows transfers in the visible neighborhood. Choose **2-Hop** for the full trail. Drag the slider or press Play to advance every 600 ms. Red marks the current transfer, future transfers fade and links to devices and beneficiaries remain visible. Switching accounts or hop depth restarts the timeline.
- Scroll to the bottom of the explanation drawer. **Export Case Brief (.md)** downloads the account assessment and chronological two-hop trail. **Export GraphML** and **Export GEXF** download the directed two-hop graph including parallel transfers. Exports cover the full trail regardless of slider position.

## Configuration

Open **Thresholds** to adjust the first four settings below. **Save thresholds** persists the changes, re-scores the loaded graph and refreshes the queue, metrics and selected account. No re-upload is required.

| Setting | Initial value | Interpretation |
| --- | ---: | --- |
| `high_risk_min` | 70 | Minimum score to flag an account |
| `medium_risk_min` | 40 | Minimum Medium score, strictly below High |
| `pass_through_ratio_min` | 0.85 | Minimum outflow-to-inflow ratio, expressed as a fraction from 0 to 1 |
| `rapid_hop_minutes` | 30 | Positive window for an onward transfer |
| `repeat_share_target` | 0.20 | Fraction of distinct counterparties with multiple transfers at which the share factor reaches 1 |
| `repeat_volume_multiple` | 1.5 | Multiple of median account volume at which the repeated volume factor reaches 1 |

For advanced settings edit `backend/config/thresholds.json`. Keep the existing keys, severity cutoffs within 0–100, nonnegative feature weights summing to 1.0, `ml_weight` within 0–1 and `isolation_forest_contamination` above 0 and at most 0.5. The initial weights are uncalibrated. After a manual file edit, re-upload or save through **Thresholds** to recompute results. The API also accepts partial JSON updates at `POST /api/config/thresholds`.
- `frontend/src/index.css` defines the Paper & Slate theme. The frontend bundles Inter locally and falls back to system fonts.
- The frontend uses `http://127.0.0.1:8000` by default. Set `VITE_API_URL` to the backend origin without `/api` before starting or building Vite to override it.

## Backend API

Run a single backend worker so all requests use the same in-memory graph.

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/health` | Check server availability |
| GET | `/api/config/schema` | Read the current header mapping |
| POST | `/api/config/schema` | Save a partial or complete JSON mapping |
| GET | `/api/config/thresholds` | Read scoring weights and thresholds |
| POST | `/api/config/thresholds` | Validate a partial or complete update, recompute loaded results and persist the settings |
| POST | `/api/graph/upload` | Send multipart field `file` with a CSV or JSON transaction object or array of objects |
| GET | `/api/graph/status` | Check `loaded` and read the active summary when available |
| DELETE | `/api/graph/clear` | Clear all in-memory transaction state |
| GET | `/api/alerts` | Sort by descending risk score. Filter by severity, account ID substring (`search`) and `flagged_only` |
| GET | `/api/accounts/{account_id}/detail` | Read features, scoring breakdown, counterparties and review rationale |
| GET | `/api/accounts/{account_id}/subgraph?hops=1` | Get Cytoscape elements for the selected neighborhood |
| GET | `/api/accounts/{account_id}/replay` | Get two-hop transfers in UTC order with zero-based step indices |
| GET | `/api/metrics` | Read severity counts, label availability and evaluation results |
| GET | `/api/accounts/{account_id}/export/brief` | Download the Markdown case brief |
| GET | `/api/accounts/{account_id}/export/graph?format=graphml&hops=2` | Download a directed GraphML or GEXF file |

These seven read and export routes require a loaded dataset and return HTTP 404 when it is absent. Neighborhoods count links in both directions and retain the original edge directions and all parallel transfers. The Cytoscape flag `is_suspicious` highlights transfers touching a High account. It is a visual cue based on account scores. Replay includes transfers between any two nodes in the neighborhood and does not establish that the same funds moved through each account.

Each successful upload replaces the active graph and its analysis. Device and beneficiary relationships originate at the source account. Timestamps without a timezone are interpreted as UTC.

## Analysis

`app_state["results"]` contains `accounts` keyed by account ID and `metrics`. Each account has features, per-rule points, rule and ML scores, final score, severity, flag status and explanations. Upload responses still return the graph summary.

The pass-through rule scores the outflow-to-inflow ratio up to 100% once it meets the configured minimum. The other rules award their weight for any rapid hop, shared device or directed cycle of three to five accounts. Only transfer edges contribute to communities and cycles. Each outgoing transfer is paired with its closest strictly earlier incoming transfer. A dormant jump requires a gap longer than the configured number of days followed by at least the configured transaction count within the rapid-hop window, including the first transaction after the gap. Volume is combined inflow and outflow divided by the dataset median, or null for a zero median.

The separate repeat activity rule counts counterparties with at least two transfers in either direction, excluding self-transfers. It sums the amounts exchanged with those counterparties and compares that sum with the median combined inflow and outflow per account. It multiplies the fraction of repeat counterparties divided by its target by the repeated volume multiple divided by its target, capping each factor at one, then scales the product to 100. A missing or nonpositive median disables this rule. The higher of this score and the original weighted score is used, so the two scores never add together. Recurring payroll, subscriptions and regular suppliers can produce similar patterns. Review the underlying activity before drawing conclusions.

With at least ten accounts, Isolation Forest uses standardized numeric features and excludes identifiers, labels, duplicate fan counts and the new repeated volume fields. Missing measurements are filled with the observed column median for ML only. Entirely missing columns are omitted. Anomaly scores are scaled relative to the uploaded accounts. The default blend uses 65% rules and 35% ML. Smaller uploads use rules alone.

Evaluation covers accounts involved in labeled transfers. Both endpoints inherit the transaction label and any positive label takes precedence. Zero, false and benign labels count as negatives. Unrecognized nonempty categories count as positives. Undefined rates are null. Scores are screening signals, not calibrated probabilities.

### Compare scoring methods

From the repository root, run the following against a labeled upload using the same schema mapping as the app.

```powershell
.\.venv\Scripts\python.exe backend/compare_scores.py "$HOME\Downloads\transactions_10000.csv"
```

Replace the file path with your own if needed. The command reads the file locally and prints precision, recall, false-positive rate and confusion counts for the weighted baseline and the tuned rule. Both use the same thresholds, anomaly scores and labels. It does not modify the running server.

The tuning comparison uses a stratified 70/30 split of sorted labeled account IDs with seed 42. The search compared share targets of 0.10, 0.20, 0.25, 0.33 and 0.50, volume multiples of 1, 1.5, 2, 2.5, 3 and 4, and High cutoffs of 65, 70, 75 and 80. Selection favored recall without additional false positives on the tuning accounts, retaining the existing High cutoff and the stricter repeat targets among tied candidates. Labels only enter evaluation and offline parameter selection. Both groups share the same graph, median and unsupervised model, so the held-out results do not measure performance on an independent dataset. Recheck the settings on later labeled uploads with comparable time windows and currencies.
