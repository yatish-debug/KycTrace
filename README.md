# KycTrace — FZ-2 MuleTrace India

**TEAM SHOLEY** · Prototype for the Incursion Hackathon 2027

[Download the main dataset (`transactions_10000.csv`, ~1.5 MB)](https://drive.usercontent.google.com/download?id=16uJq74wnxiLhRMJml9z_eTB09Otu4uQk&export=download&confirm=t)

[Download the Hinglish user manual (PDF, ~149 KB)](https://drive.usercontent.google.com/download?id=1ds6KZ7gEBcZFAFNoIW6p2iTYWoSJBTfj&export=download&confirm=t)

[▶ Play demo video in your browser (4 min, 1080p)](https://cdn.jsdelivr.net/gh/yatish-debug/KycTrace@acb0d6e0181ff618e61936bfab22fcdbd020c440/output/KycTrace-Showcase.mp4)

KycTrace helps analysts review transaction patterns, investigate connected accounts and document case findings. FastAPI and NetworkX build and score a directed graph from an uploaded file. React and Cytoscape display the risk queue, neighborhood, transfer timeline and explanations.

> Potential risk indicator for human review only — not proof of wrongdoing.
>
> Reference benchmarks (PaySim, Elliptic, IEEE-CIS) are for method validation only — not real Indian UPI records.

## RBI Fraud Landscape and Benchmark Lab

Open **RBI Fraud Landscape** and select either summary card to switch the annual chart between cases in lakh and amounts in ₹ crore. The offline 2021–2025 table comes from NCRP figures published in [RBI’s 9 April 2026 discussion paper, paragraph xi](https://rbi.org.in/SCRIPTS/PublicationsView.aspx?id=23810). These national reports cover digital payments across channels. They never enter scoring.

Open **Benchmark Lab**, select a dataset and press **Run … ZIP**. Choose the original Kaggle ZIP without extracting it. Keep the tab open until processing finishes. Run one archive at a time. Save **Report JSON** for a durable record of the aggregate results. **Clear lab results** removes all three reports. A backend restart also clears them. Neither action in the lab changes the analyst graph or thresholds.

| Dataset | ZIP contents and evaluation |
| --- | --- |
| [PaySim](https://www.kaggle.com/datasets/ealaxi/paysim1) | One simulated mobile-money CSV. Predict isFraud from type, amount, opening balances and sender opening balance minus amount. Post-transfer balances and isFlaggedFraud are excluded. Simulation rules can make these patterns unusually easy to detect. |
| [Elliptic](https://www.kaggle.com/datasets/ellipticco/elliptic-data-set) | Include elliptic_txs_classes.csv, elliptic_txs_features.csv and elliptic_txs_edgelist.csv. Class 1 is illicit and 2 is licit. The first 93 local attributes after ID and time plus in/out degrees describe each transaction. Unknown nodes contribute only to graph structure. Degrees use the full time step, so evaluation is retrospective. |
| [IEEE-CIS](https://www.kaggle.com/competitions/ieee-fraud-detection/data) | Join train_transaction.csv with train_identity.csv on TransactionID. Predict isFraud using amount, ProductCD, card4, card6, addr1, dist1, C1, C13, D1 and DeviceType. Missing numeric values use −1. Unlabeled competition test data and sample submissions are ignored. |

Each run fits a separate scikit-learn decision tree with maximum depth 10, minimum leaf size 20 and seed 42. The split uses the lower 80th percentile of labeled transaction times. All ties at the boundary go into the holdout. The holdout includes every labeled record from that point on. The API returns ratios, with null for undefined rates. Precision is TP/(TP+FP), recall is TP/(TP+FN) and false-alert rate is FP/(FP+TN). These are transaction benchmarks and cannot establish live account-level performance.

Use POST /api/benchmarks/{dataset} with multipart field `file` and dataset `paysim`, `elliptic` or `ieee`. GET /api/benchmarks lists successful reports and DELETE /api/benchmarks clears them. Use trusted archives up to 2 GB uncompressed. The local upload handler may temporarily spool large files to disk during processing. The app retains only aggregate reports and filenames in server memory. Keep archives outside the repository.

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

### UptimeRobot setup

The backend responds to GET and HEAD on `/health` and `/api/health` with HTTP 200 and `Cache-Control: no-store`. GET returns `{"status":"ok"}`. This checks whether FastAPI responds even when the graph is empty. It does not run scoring or expose dataset details.

1. Deploy the updated backend. Route only the health path through your public HTTPS gateway for monitoring. Keep the analyst API and documentation private.
2. In [UptimeRobot](https://dashboard.uptimerobot.com/), add an HTTP(S) monitor named **KycTrace API**. Use your deployed backend URL followed by `/health`. If your gateway forwards only `/api`, use `/api/health`. The hosted monitor needs a publicly reachable URL.
3. Choose HEAD or GET, set a five-minute interval, select your alert contacts and save. Expect HTTP 200. For a keyword check, use GET and check for `"status":"ok"`.
4. Verify the public URL with the commands below. Confirm the JSON response to avoid monitoring a frontend fallback page. See [UptimeRobot’s troubleshooting guide](https://help.uptimerobot.com/en/articles/11358466-how-to-debug-a-monitor-showing-as-down-in-uptimerobot) for failed checks.

```powershell
$healthUrl = Read-Host "Enter the complete public health URL"
curl.exe -i $healthUrl
curl.exe -I $healthUrl
```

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
| GET, HEAD | `/health`, `/api/health` | Check server availability |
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

By default both endpoints inherit recognized transaction labels. Positive labels take precedence. Zero, false and benign labels count as negatives. One, true, mule and fraud count as positives. Unrecognized values are excluded until explicitly mapped. Undefined rates are null. A risk score is a screening signal and does not measure the probability of wrongdoing.

## Investigating an uploaded graph

1. Open **Validate** in the risk queue. Inspect label frequencies, missing labels, duplicate transaction IDs, nonpositive amounts and entity counts. Use the provider's data dictionary to map each class to a positive or negative source, destination, both endpoints or exclusion. An endpoint without a mapped observation remains unknown. Applying this mapping changes only the evaluation and lasts for this dataset session. A transaction fraud label alone cannot establish a mule account.
2. To evaluate a separate account graph, select a previously unused labeled CSV or JSON in **Validate**, map its labels and run the test. Use a consistent ID namespace. Duplicate IDs, nonpositive amounts and transaction ID overlap block evaluation. Check the shared-account count and file provenance before describing the test as independent. Current thresholds are used. Scaling, imputation, Isolation Forest and anomaly normalization are fitted on active graph features. Graph structure and peer volumes are computed within the test graph. No test file replaces the live data. Testing a split from an already tuned file is only a workflow check.
3. **Rings** shows representative directed cycles of three to five distinct accounts. The bounded search stops at the first qualifying cycle for each uncovered root. Paths can overlap. Ranking uses flagged member count, mean score and volume of internal transfers. Cycles need not occur chronologically. Select a member to investigate. **Beneficiaries** groups distinct sources by shared recipient identifier. Common merchants and family accounts can create legitimate links.
4. Select **Money flow** on an account to compare observed receipts and payments in a Sankey diagram. **FIFO estimate** follows one incoming transaction for up to six onward hops using the oldest recorded credits first. It excludes self-transfers and nonpositive amounts. Credits at a given timestamp become available only after debits at that timestamp. Ties use transaction ID order. Unfunded portions are untracked. Bands show the allocated portion, and the table also shows the full payment. Never add values across hops to estimate total loss. Unknown opening balances, other accounts, mixed currencies and incomplete history can invalidate assumptions.
5. Expand **Case notes & review status**, save the current assessment, then use **Cases** to return to it. Notes and status are kept in server memory for the active graph and shared by local clients. Save edits before switching accounts. Use **Case Brief PDF** or **Case Brief MD** to retain a copy before clearing, replacing or restarting. The PDF is generated locally in the browser, including the actual two-hop timeline. Handle downloaded files as sensitive records.

The investigation API uses GET `/api/investigations`, GET `/api/accounts/{account_id}/trail?seed={txn_id}&hops=3`, POST `/api/accounts/{account_id}/case` and POST `/api/validation`. Use the session identifier from investigations for case updates and validation. Validation accepts multipart fields `session`, optional `file` and optional JSON string `mapping`. Omit the mapping for inspection only.

### Compare scoring methods

From the repository root, run the following against a labeled upload using the same schema mapping as the app.

```powershell
.\.venv\Scripts\python.exe backend/compare_scores.py "$HOME\Downloads\transactions_10000.csv"
```

Replace the file path with your own if needed. The command reads the file locally and prints precision, recall, false-positive rate and confusion counts for the weighted baseline and the tuned rule. Both use the same thresholds, anomaly scores and labels. It does not modify the running server.

The tuning comparison uses a stratified 70/30 split of sorted labeled account IDs with seed 42. The search compared share targets of 0.10, 0.20, 0.25, 0.33 and 0.50, volume multiples of 1, 1.5, 2, 2.5, 3 and 4, and High cutoffs of 65, 70, 75 and 80. Selection favored recall without additional false positives on the tuning accounts, retaining the existing High cutoff and the stricter repeat targets among tied candidates. Labels only enter evaluation and offline parameter selection. Both groups share the same graph, median and unsupervised model, so the held-out results do not measure performance on an independent dataset. Recheck the settings on later labeled uploads with comparable time windows and currencies.
